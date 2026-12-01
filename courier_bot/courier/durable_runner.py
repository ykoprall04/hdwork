import json
import time
import uuid
import threading
from pathlib import Path
from .http import BeforeSendError, TransportError
from .raw_log import logger, observe


class WorkerLease:
    def __init__(self, internal, clock=time.monotonic):
        self.internal, self.clock = internal, clock
        self.worker_id, self.token, self.until, self.renew_at = str(uuid.uuid4()), None, 0, 0

    def ensure(self):
        now = self.clock()
        if self.token and now < self.renew_at and now + 15 < self.until:
            return
        action = 'renew' if self.token and now < self.until else 'acquire'
        try:
            result = self.internal.lease(action, self.worker_id, self.token if action == 'renew' else None)
            ttl = result.get('lease_ms')
            if result.get('ok') is not True or type(ttl) is not int or not 20000 <= ttl <= 60000 or not isinstance(result.get('lease_token'), str):
                raise TransportError()
            until = now + ttl / 1000
            if self.clock() + 15 >= until:
                raise TransportError()
            self.token, self.until, self.renew_at = result['lease_token'], until, now + 10
            self.internal.worker = {'id': self.worker_id, 'lease_token': self.token}
        except TransportError as error:
            self.internal.worker, self.renew_at = None, 0
            if error.status in (401, 403, 409):
                self.token, self.until = None, 0
            raise
        except Exception:
            self.internal.worker = None
            self.token, self.until, self.renew_at = None, 0, 0
            raise

    def close(self):
        try:
            if self.token:
                self.internal.lease('release', self.worker_id, self.token)
        except Exception:
            pass
        finally:
            self.internal.worker, self.token = None, None


class DurableCourier:
    def __init__(self, telegram, internal, journal, policy, lease, *, poll=False, send=False,
                 clock=time.monotonic, stopped=lambda: False, report=lambda _code: None, database_routing=False, fifo_ack=False, ack_internal=None, scheduler=None, inbound_telegram=None, forward_internal=None, media_dir=None, media_telegram=None):
        self.telegram, self.internal, self.journal, self.policy, self.lease = telegram, internal, journal, policy, lease
        self.poll, self.send, self.clock, self.stopped = poll, send, clock, stopped
        self.database_routing = database_routing
        self.wakeup=threading.Event()
        from .inbound_io import PollPump
        self.poll_pump=PollPump(inbound_telegram,self.wakeup.set,clock) if inbound_telegram else None
        self.forward_internal=forward_internal
        self.media_dir=media_dir
        self.media_telegram=media_telegram
        self.media_cleanup_day=None
        self.media_next_at=0
        from .ack_pump import AckPump
        self.forward_pump=AckPump(self.wakeup.set) if forward_internal else None
        self.media_pump=AckPump(self.wakeup.set) if media_dir and media_telegram and Path(media_dir).is_absolute() else None
        self.scheduler=scheduler
        self.active=False
        self.routing_at=0
        self.fifo_ack = fifo_ack
        self.ack_internal = ack_internal
        if fifo_ack and ack_internal is None:
            raise ValueError('dedicated_ack_client_required')
        from .ack_pump import AckPump
        self.ack_pump = AckPump(self.wakeup.set) if fifo_ack else None
        self.cooldown_until = 0
        self.poll_cooldown_until = 0
        def technical_report(code):
            reasons = {'inbox_quarantined_review_required', 'inbox_backend_unavailable', 'outbox_ack_stale_cached_result_retained', 'outbox_ack_pending'}
            logger().emit('COURIER_NOTICE', reason=code.upper() if code in reasons else 'REDACTED')
            report(code)
        self.report = technical_report

    def flush_events(self):
        if self.forward_pump:
            return self.flush_events_independent()
        for _ in range(5):
            if self.stopped():
                return
            row = self.journal.next_event()
            if not row:
                return
            self.lease.ensure()
            try:
                ack = observe('INBOX_FORWARD', lambda: self.internal.event(json.loads(row['payload'])))
                if ack.get('ok') is not True:
                    raise TransportError()
                observe('JOURNAL_INBOX_ACK', lambda: self.journal.accepted(row, ack.get('receipt_id')), correlationId=ack.get('receipt_id'))
            except TransportError as error:
                self.journal.defer(row, terminal=error.status in (400, 403, 409, 413), retry_after=error.retry_after)
                self.report('inbox_quarantined_review_required' if error.status in (400,403,409,413) else 'inbox_backend_unavailable')
                return
            except (KeyError, ValueError, TypeError):
                self.journal.defer(row)
                return

    def flush_events_independent(self):
        done=self.forward_pump.poll()
        if done:
            row,result,error=done
            if error is None and isinstance(result,dict) and result.get('ok') is True:
                self.journal.accepted(row,result.get('receipt_id'))
            else:
                terminal=getattr(error,'status',0) in (400,403,409,413)
                self.journal.defer(row,terminal=terminal,retry_after=getattr(error,'retry_after',0))
                logger().emit('INBOX_FORWARD_RETRY',error=error,status='ERROR')
        if self.forward_pump.pending is None and not self.stopped():
            row=self.journal.next_event()
            if row:
                self.lease.ensure();worker=getattr(self.internal,'worker',None)
                self.forward_internal.worker=dict(worker) if isinstance(worker,dict) else worker
                self.forward_pump.submit(row,lambda:observe('INBOX_FORWARD',lambda:self.forward_internal.event(json.loads(row['payload']))))

    def mark_photo_delivered(self, ack):
        if ack.get('photoKey'):
            from .photos import mark_delivered
            mark_delivered(self.media_dir, ack['photoKey'])

    def flush_ack(self):
        age_check=getattr(self.journal,'overdue_acks',None)
        for row in age_check() if callable(age_check) else ():
            logger().emit('ACK_STALLED',correlationId=row['delivery_id'],queueAgeMs=row['age_ms'],status='ERROR',reason='ACK_OVERDUE')
        if self.fifo_ack:
            return self.flush_ack_independent()
        row = self.journal.next_ack()
        if not row:
            return
        ack = json.loads(row['ack'])
        self.lease.ensure()
        try:
            result = observe('ACK', lambda: self.internal.settle(ack, ack['result']), correlationId=ack.get('delivery_id'))
            if result.get('ok') is not True:
                raise TransportError()
            self.mark_photo_delivered(ack)
            observe('JOURNAL_ACK_FINISH', lambda: self.journal.finish_ack(row), correlationId=ack.get('delivery_id'))
        except TransportError as error:
            if error.status == 409:
                observe('JOURNAL_ACK_FINISH', lambda: self.journal.finish_ack(row), correlationId=ack.get('delivery_id'))
                self.report('outbox_ack_stale_cached_result_retained')
            else:
                self.journal.defer_ack(row, retry_after=error.retry_after)
                self.report('outbox_ack_pending')

    def flush_ack_independent(self):
        done = self.ack_pump.poll()
        if done:
            row, result, error = done
            if error is None and (not isinstance(result, dict) or result.get('ok') is not True):
                error = TransportError()
            if error is None:
                self.mark_photo_delivered(json.loads(row['ack']))
                settled = self.journal.finish_ack(row)
                logger().emit('ACK' if settled else 'ACK_SUPERSEDED', correlationId=row['delivery_id'], status='OK')
            else:
                state = self.journal.defer_ack(row, retry_after=getattr(error, 'retry_after', 0), max_attempts=8,
                                               terminal=getattr(error, 'status', 0) in (400, 401, 403, 409, 413))
                logger().emit('ACK_RECONCILIATION_REQUIRED' if state == 'ACK_REVIEW' else 'ACK_RETRY',
                              error=error, correlationId=row['delivery_id'], status='ERROR', attempt=row['attempts']+1)
        if self.ack_pump.pending is not None or self.stopped():
            return
        row = self.journal.next_ack(independent=True)
        if row:
            self.lease.ensure()
            worker = getattr(self.internal, 'worker', None)
            self.ack_internal.worker = dict(worker) if isinstance(worker, dict) else worker
            ack = json.loads(row['ack'])
            self.ack_pump.submit(row, lambda: observe('ACK_HTTP', lambda: self.ack_internal.settle(ack, ack['result']), correlationId=row['delivery_id']))

    def poll_requested_media(self):
        if not self.media_pump:
            return
        done = self.media_pump.poll()
        if done:
            _, day, error = done
            if error:
                logger().emit('CHAT_PHOTO_CACHE_FAILED', status='ERROR')
            else:
                self.media_cleanup_day = day
        if self.media_pump.pending is not None or self.clock() < self.media_next_at:
            return

        def media_work():
            from .photos import cleanup_due, fetch_requested
            root = Path(self.media_dir)
            day = cleanup_due(root, self.media_cleanup_day)
            fetch_requested(self.media_telegram, root, self.policy.bot_id)
            return day

        self.media_next_at = self.clock() + 2
        self.media_pump.submit(True, media_work)

    def close(self):
        if self.poll_pump:self.poll_pump.close()
        if self.forward_pump:self.forward_pump.close()
        if self.media_pump:self.media_pump.close()
        if self.ack_pump:
            self.ack_pump.close()

    def recommended_delay(self):
        return self.scheduler.delay(self.active) if self.scheduler else 2

    def run_once(self):
        self.active=False
        if self.stopped():
            return
        self.lease.ensure()
        if self.fifo_ack:
            self.flush_ack()
        if self.database_routing and (not self.scheduler or self.clock()>=self.routing_at):
            configuration = observe('ROUTING', self.internal.routing)
            if configuration.get('ok') is not True:
                raise TransportError()
            self.policy.refresh(configuration)
            self.routing_at=self.clock()+15
        command_settings=getattr(self.policy,'command_settings',None)
        ingress_ready=command_settings is None or command_settings.ready
        if self.poll and ingress_ready and self.poll_pump:
            done=self.poll_pump.take(self.journal.offset)
            if done:
                updates,error=done
                if error:logger().emit('TELEGRAM_POLL_RETRY',error=error,status='ERROR')
                else:
                    observe('JOURNAL_INCOMING',lambda:self.journal.append(updates,self.policy.prepare))
                    logger().emit('TELEGRAM_POLL_RESULT',count=len(updates))
        elif self.poll and ingress_ready and self.clock() >= self.poll_cooldown_until:
            try:
                updates = observe('TELEGRAM_POLL', lambda: self.telegram.updates(self.journal.offset))
            except TransportError as error:
                self.poll_cooldown_until = self.clock() + max(2, error.retry_after if error.status == 429 else 5)
                updates = None
            if updates is not None:
                observe('JOURNAL_INCOMING', lambda: self.journal.append(updates, self.policy.prepare))
                logger().emit('TELEGRAM_POLL_RESULT', count=len(updates))
        if self.poll and not self.stopped():
            self.flush_events()
        if not self.stopped():
            self.poll_requested_media()
        reason = 'SEND_DISABLED' if not self.send else 'STOPPED' if self.stopped() else 'COOLDOWN' if self.clock() < self.cooldown_until else None
        if reason:
            logger().emit('OUTBOX_BLOCKED', reason=reason, waitMs=max(0, self.cooldown_until-self.clock())*1000)
            return
        self.flush_ack()
        ack_pending = self.journal.has_ack()
        if (ack_pending and not self.fifo_ack) or self.stopped():
            logger().emit('OUTBOX_BLOCKED', reason='ACK_PENDING' if ack_pending else 'STOPPED')
            return
        self.lease.ensure()
        if self.scheduler and self.scheduler.state['global_at']>self.scheduler.clock():
            return
        deliveries = observe('OUTBOX_CLAIM', lambda:self.internal.claim(exclude_chats=self.scheduler.blocked()) if self.scheduler else self.internal.claim())
        logger().emit('OUTBOX_CLAIM_RESULT', count=len(deliveries) if isinstance(deliveries, list) else 0, reason='CLAIMED' if deliveries else 'NO_ELIGIBLE_MESSAGE')
        if not isinstance(deliveries, list) or len(deliveries) > 1:
            raise TransportError()
        for delivery in deliveries:
            if self.stopped():
                return
            self.lease.ensure()
            correlation = delivery.get('delivery_id')
            logger().emit('DELIVERY_START', correlationId=correlation, attempt=delivery.get('attempt', 0))
            telegram_called=False
            try:
                cached = observe('JOURNAL_BEGIN', lambda: self.journal.begin_delivery(delivery, strict=True) if self.fifo_ack else self.journal.begin_delivery(delivery), correlationId=correlation)
                if not cached:
                    self.policy.outgoing(delivery['payload'])
                if not cached and getattr(self.policy, 'dispatch_authorization_required', False) and not observe('AUTHORIZE', lambda: self.internal.authorize_delivery(delivery), correlationId=correlation):
                    raise TransportError(403)
                if not cached and self.scheduler:
                    self.scheduler.reserve(delivery['payload']['chat_id'])
                telegram_called=True
                message_id = cached or str(observe('TELEGRAM_SEND', lambda: self.telegram.send(delivery['payload']), correlationId=correlation))
                result = {'result': 'sent', 'telegram_message_id': message_id}
            except TransportError as error:
                if error.status == 429 and self.scheduler and telegram_called:
                    self.scheduler.limited(delivery['payload']['chat_id'],error.retry_after)
                elif error.status == 429:
                    self.cooldown_until = self.clock() + max(1, error.retry_after)
                code = {400: 'BAD_REQUEST', 403: 'FORBIDDEN', 429: 'RATE_LIMIT'}.get(error.status, 'NETWORK')
                if telegram_called and isinstance(error, BeforeSendError):
                    code = 'NETWORK_BEFORE_SEND'
                    logger().emit('TELEGRAM_BEFORE_SEND_FAILURE', correlationId=correlation,
                                  attempt=delivery.get('attempt', 0), phase=error.phase, reason=code)
                elif telegram_called and error.status == 0 and error.transient_network:
                    code = 'NETWORK_RETRY_UNCERTAIN'
                    logger().emit('TELEGRAM_UNCERTAIN_NETWORK_FAILURE', correlationId=correlation,
                                  attempt=delivery.get('attempt', 0), phase=getattr(error, 'phase', 'UNKNOWN'), reason=code)
                result = {'result': 'failed' if error.status in (400, 403) else 'retry',
                          'error_code': code, 'retry_after': min(300, max(0, error.retry_after))}
                if telegram_called and getattr(error, 'telegram_error', None):
                    result['telegram_error'] = error.telegram_error
            observe('JOURNAL_RESULT', lambda: self.journal.delivery_result(delivery, result), correlationId=correlation)
            self.active=True
            if self.scheduler and result['result']=='sent':
                self.scheduler.durable_success(delivery['payload']['chat_id'])
            logger().emit('DELIVERY_RESULT', correlationId=correlation, status=result['result'].upper(), retryAfterMs=result.get('retry_after', 0)*1000)
            if not self.stopped():
                self.flush_ack()
