// Retry only transport failures explicitly classified as temporary by Courier.
const beforeSendCode='NETWORK_BEFORE_SEND';
const uncertainRetryCode='NETWORK_RETRY_UNCERTAIN';
const networkRetryDelays=[5000,15000,30000];
const networkRetry=code=>code===beforeSendCode||code===uncertainRetryCode;
const networkRetryDelay=(code,attempts)=>networkRetry(code)?networkRetryDelays[attempts-1]:undefined;
// A later rejection cannot establish whether an earlier attempt was delivered.
const deliveryError=(previous,code)=>code!==null&&previous===uncertainRetryCode?previous:code;
const uncertainCodes=new Set([uncertainRetryCode,'NETWORK','UNKNOWN','ECONNRESET','ETIMEDOUT','LEASE_EXPIRED']);
function uncertain(code){return uncertainCodes.has(code);}
function settlementState(result,code,attempts,maxAttempts){
 if(result==='sent')return 'SENT';
 return result==='retry'&&attempts<maxAttempts&&(code==='RATE_LIMIT'||networkRetryDelay(code,attempts))?'QUEUED':'DEAD';
}
function feedbackState(row){
 if(!row)return null;
 if(row.state==='SENT'&&row.telegram_message_id)return 'TERKIRIM';
 if(row.state==='QUEUED'&&row.last_error_code===uncertainRetryCode)return 'ANTRE';
 if(uncertain(row.last_error_code)||row.state==='SENDING'&&(!Number.isFinite(Number(row.lease_until_ms))||Number(row.lease_until_ms)<=Date.now()))return 'TIDAK_PASTI';
 if(row.state==='SENT'||row.state==='DEAD'&&!row.last_error_code)return 'TIDAK_PASTI';
 if(row.state==='SENDING')return 'MENGIRIM';
 return row.state==='DEAD'?'GAGAL':'ANTRE';
}
module.exports={uncertain,settlementState,feedbackState,beforeSendCode,uncertainRetryCode,networkRetry,networkRetryDelay,deliveryError};
