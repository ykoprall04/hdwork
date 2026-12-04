import type {BimaSnapshot,BimaStatus} from './BimaCell';
export type Feedback={status:string;deliveryId:string;errorCode:string|null};
export type Work={bima?:BimaSnapshot;escalated?:boolean;inet?:string|null;snOnt?:string|null;purpose?:string;feedback?:Feedback|null;id:string;command:string;module:string;status:string;decision:string|null;duplicateOf:string|null;ownerId:number|null;ownerName:string|null;finalName:string|null;version:number;scIn:string|null;inetMasked:string|null;receivedAt:string;startedAt:string|null;finishedAt:string|null;note:string|null};
export type WorkList={data:Work[];page:number;hasMore:boolean;serverNow:string;bimaStatus?:BimaStatus;capabilities?:{escalate:boolean;completionConfirmation:boolean;bima?:boolean}};
export type Detail={data:Work;capabilities?:{escalate:boolean;completionConfirmation:boolean};originalMessage?:string|null;fields?:Record<string,string|null>;requestText?:string|null;previous:Work|null;history:{id:string;action:string;from:string;to:string;actor:string;at:string;note:string|null;previousOwnerId:number|null;previousOwnerName?:string|null;ownerId:number|null}[];page:number;hasMore:boolean;serverNow:string};
function elapsed(start:string|null,now:number){
 const began=start?Date.parse(start):NaN;
 return Number.isFinite(now)&&Number.isFinite(began)?Math.max(0,now-began):null;
}
export function duration(start:string|null,now:number){const ms=elapsed(start,now);if(ms===null)return '—';const seconds=Math.floor(ms/1000);return [Math.floor(seconds/3600),Math.floor(seconds/60)%60].map(n=>String(n).padStart(2,'0')).join(':');}
export function ownsActiveOrder(order: Work, userId: string | number | undefined) {
  return order.status === 'IN_PROGRESS' && order.ownerId != null && String(order.ownerId) === String(userId);
}

export function visibleActions(order:Work,user:{id:number;role:string;modules?:string[]}){if(user.role!=='HD'||user.modules&&!user.modules.includes(order.module))return [];const own=String(order.ownerId)===String(user.id);if(order.status==='WAITING'&&!order.duplicateOf)return ['PICK'];if(order.status==='DUPLICATE'&&!order.decision)return ['CONTINUE_DUPLICATE','REJECT_DUPLICATE'];if(order.status==='IN_PROGRESS')return own?['DONE','ESCALATE','FAILED',...(order.duplicateOf?['REJECT_DUPLICATE']:[])]:['TAKEOVER'];if(['DONE','FAILED'].includes(order.status)||order.status==='DUPLICATE'&&order.decision==='REJECT_DUPLICATE')return ['REOPEN'];return [];}
export function areaIncludes(area:string,modules:string[]){return area==='ALL'||modules.some(m=>area==='TIAL'?['TIAL','REQ'].includes(m):area==='LOGIC'?['LOGIC_PSB','LOGIC_MO'].includes(m):area==='B2C'?['TIAL','REQ','LOGIC_PSB','LOGIC_MO'].includes(m):m===area);}
export const labels:Record<string,string>={ACTION_REJECTED:'TINDAKAN DITOLAK',WEB_ORDER_CREATED:'ORDER DIBUAT',ORDER_RECEIVED:'ORDER MASUK',DUPLICATE_ORDER_RECORDED:'DUPLIKAT DICATAT',STATUS_CHANGED:'PERUBAHAN STATUS',TELEGRAM_STATUS_DEFERRED_BATCH12:'Pesan Telegram tersimpan; status tidak diubah',EDIT_REQUIRES_REVIEW:'Perubahan pesan menunggu peninjauan',COMMAND_VALIDATION_REJECTED:'Perintah tidak memenuhi validasi',WAITING:'ORDER MASUK',IN_PROGRESS:'PROSES CEK',DONE:'DONE',FAILED:'GAGAL',DUPLICATE:'DUPLIKAT',ESCALATE:'ESKALASI',PICK:'PICK',TAKEOVER:'AMBIL ALIH',CONTINUE_DUPLICATE:'LANJUT CEK',REJECT_DUPLICATE:'TOLAK DUPLIKAT',REOPEN:'BUKA KEMBALI'};

export function scopeKey(user:{id:number;role:string;modules?:string[]}|null){return JSON.stringify([user?.id,user?.role,[...(user?.modules||[])].sort()]);}

export function workDuration(order:Pick<Work,'startedAt'|'finishedAt'|'status'>,now:number){return duration(order.startedAt,order.finishedAt?Date.parse(order.finishedAt):order.status==='IN_PROGRESS'?now:NaN);}


export function minutesSince(receivedAt: string, now: number) {
  const received = Date.parse(receivedAt);
  return Number.isFinite(received) && Number.isFinite(now) ? `${Math.max(0, Math.floor((now - received) / 60_000))} menit` : '—';
}

export function activeDurationTone(order:Pick<Work,'startedAt'|'finishedAt'|'status'>,now:number){
 const ms=order.status==='IN_PROGRESS'&&!order.finishedAt?elapsed(order.startedAt,now):null;
 return ms===null?undefined:ms>=60*60_000?'long':ms>=15*60_000?'medium':'short';
}
