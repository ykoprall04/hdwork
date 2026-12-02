const prefix='hdwork2:incoming-cursor:';
const memory=new Map<string,string>();
export const cursorKey=(account:string,id:string)=>prefix+encodeURIComponent(account)+':'+id;
export function validSequence(value:unknown):value is string{return typeof value==='string'&&/^(0|[1-9]\d{0,19})$/.test(value);}
export function later(a:string,b:string){return a.length>b.length||a.length===b.length&&a>b;}
export function readCursor(account:string,id:string){
 const key=cursorKey(account,id);let saved:string|null=null;
 try{saved=localStorage.getItem(key);}catch{/* session fallback below */}
 const fallback=memory.get(key);
 return validSequence(saved)?fallback&&later(fallback,saved)?fallback:saved:fallback??null;
}
export function saveCursor(account:string,id:string,sequence:string){
 if(!validSequence(sequence))return false;
 const previous=readCursor(account,id);if(previous&&!later(sequence,previous))return true;
 const key=cursorKey(account,id);memory.set(key,sequence);let persisted=true;
 try{localStorage.setItem(key,sequence);}catch{persisted=false;}
 window.dispatchEvent(new Event('hdwork2:incoming-read'));return persisted;
}
export function initializeCursor(account:string,id:string,sequence:string){
 if(validSequence(sequence)&&readCursor(account,id)===null)return saveCursor(account,id,sequence);
 return true;
}
export function unread(account:string,id:string,sequence:string){const cursor=readCursor(account,id);return validSequence(sequence)&&cursor!==null&&later(sequence,cursor);}
export function sortUnread<T extends {id:string}>(orders:T[],isUnread:(id:string)=>boolean){return orders.map((order,index)=>({order,index})).sort((a,b)=>Number(isUnread(b.order.id))-Number(isUnread(a.order.id))||a.index-b.index).map(x=>x.order);}

const seenPrefix='hdwork2:incoming-seen:';
const seenInTab=new Map<string,Set<string>>();
const seenKey=(account:string,id:string)=>seenPrefix+encodeURIComponent(account)+':'+id;

function seen(account:string,id:string){
 const key=seenKey(account,id);
 const values=new Set(seenInTab.get(key));
 try{
  const persisted=JSON.parse(localStorage.getItem(key)||'[]');
  if(Array.isArray(persisted))for(const sequence of persisted)if(validSequence(sequence))values.add(sequence);
 }catch{/* tab fallback below */}
 return values;
}

export function markIncomingSeen(account:string,id:string,sequence:string){
 if(!validSequence(sequence))return false;
 const cursor=readCursor(account,id);
 if(cursor!==null&&!later(sequence,cursor))return true;
 const key=seenKey(account,id),values=seen(account,id);
 if(values.has(sequence))return true;
 values.add(sequence);seenInTab.set(key,values);
 let persisted=true;
 try{localStorage.setItem(key,JSON.stringify([...values]));}catch{persisted=false;}
 window.dispatchEvent(new Event('hdwork2:incoming-read'));
 return persisted;
}

export function unreadIncomingCount(account:string,id:string,sequences:string[]){
 const values=seen(account,id),cursor=readCursor(account,id);
 if(cursor===null)return 0;
 return sequences.filter(sequence=>validSequence(sequence)&&later(sequence,cursor)&&!values.has(sequence)).length;
}

// Advance the persistent watermark only over a verified prefix. A visible
// newer reply must not clear unread older replies in the same conversation.
export function compactIncomingSeen(account:string,id:string,sequences:string[]){
 const cursor=readCursor(account,id),values=seen(account,id);
 if(cursor===null||!values.size)return;
 let newestSeen=cursor,firstUnread:string|undefined;
 for(const sequence of sequences){
  if(!validSequence(sequence)||!later(sequence,cursor)||values.has(sequence))continue;
  if(!firstUnread||later(firstUnread,sequence))firstUnread=sequence;
 }
 for(const sequence of sequences){
  if(values.has(sequence)&&later(sequence,newestSeen)&&(!firstUnread||later(firstUnread,sequence)))newestSeen=sequence;
 }
 if(newestSeen===cursor||!saveCursor(account,id,newestSeen))return;
 const remaining=new Set([...values].filter(sequence=>later(sequence,newestSeen))),key=seenKey(account,id);
 seenInTab.set(key,remaining);
 try{localStorage.setItem(key,JSON.stringify([...remaining]));}catch{/* watermark already saved */}
}
