import http.client
import socket
import ssl
import unittest
from unittest.mock import patch

from courier.http import BeforeSendError, TransportError, telegram_transport


class TelegramBeforeSendTests(unittest.TestCase):
    url = 'https://telegram.test/sendMessage'

    def test_temporary_tcp_and_dns_failures_are_before_send(self):
        for error, phase in (
            (ConnectionResetError(10054, 'fixture'), 'TCP'),
            (socket.gaierror(socket.EAI_AGAIN, 'fixture'), 'DNS'),
        ):
            with self.subTest(phase=phase), patch.object(http.client.HTTPConnection, 'connect', side_effect=error):
                with self.assertRaises(BeforeSendError) as failure:
                    telegram_transport().post(self.url, {})
                self.assertEqual(failure.exception.phase, phase)

    def test_tls_handshake_reset_is_before_send(self):
        left, right = socket.socketpair()
        with left, right, patch.object(http.client.HTTPConnection, 'connect', lambda self: setattr(self, 'sock', left)):
            with patch.object(ssl.SSLSocket, 'do_handshake', side_effect=ConnectionResetError(10054, 'fixture')):
                with self.assertRaises(BeforeSendError) as failure:
                    telegram_transport().post(self.url, {})
        self.assertEqual(failure.exception.phase, 'TLS')

    def test_response_reset_and_timeout_are_temporary_and_uncertain(self):
        for error in (ConnectionResetError(10054, 'fixture'), TimeoutError('fixture')):
            with self.subTest(error=type(error)), patch.object(http.client.HTTPSConnection, 'getresponse', side_effect=error):
                with patch.object(http.client.HTTPSConnection, 'request'):
                    with self.assertRaises(TransportError) as failure:
                        telegram_transport().post(self.url, {})
                self.assertNotIsInstance(failure.exception, BeforeSendError)
                self.assertTrue(failure.exception.transient_network)

    def test_certificate_error_is_not_retryable(self):
        with patch.object(http.client.HTTPSConnection, 'connect', side_effect=ssl.SSLCertVerificationError('fixture')):
            with self.assertRaises(TransportError) as failure:
                telegram_transport().post(self.url, {})
        self.assertNotIsInstance(failure.exception, BeforeSendError)
        self.assertFalse(failure.exception.transient_network)


if __name__ == '__main__':
    unittest.main()
