import {useEffect,useState} from 'react';
import {useWorkData} from './hooks';
import {compactIncomingSeen,initializeCursor,unread,unreadIncomingCount} from './incoming-cursor';

type Incoming = {id:string;sequence:string;sequences?:string[]};
export function useIncoming(account:string,area:string,enabled:boolean,exact=false){
 const summary=useWorkData<{data:Incoming[]}>('/chat/incoming-summary?'+new URLSearchParams({area,...(exact?{includeSequences:'1'}:{})}),{area,enabled});
 const [,redraw]=useState(0),[storageWarning,setStorageWarning]=useState(false);
 useEffect(()=>{
  let active=true;
  function update(){
   if(!active||!summary.data)return;
   let persisted=true;
   for(const row of summary.data.data){
    if(!summary.loading&&!summary.error&&!initializeCursor(account,row.id,row.sequence))persisted=false;
    if(!summary.loading&&!summary.error&&row.sequences)compactIncomingSeen(account,row.id,row.sequences);
   }
   if(!persisted)setStorageWarning(true);
   redraw(n=>n+1);
  }
  void Promise.resolve().then(update);
  // Read events can be emitted by cursor compaction. Defer until it finishes.
  const onRead=()=>void Promise.resolve().then(update);
  window.addEventListener('storage',onRead);window.addEventListener('hdwork2:incoming-read',onRead);
  return()=>{active=false;window.removeEventListener('storage',onRead);window.removeEventListener('hdwork2:incoming-read',onRead);};
 },[account,summary.data,summary.error,summary.loading]);
 const rows=new Map(summary.data?.data.map(row=>[row.id,row]));
 const unreadCount=(id:string)=>{
  const row=rows.get(id);
  if(!enabled||!row)return 0;
  return exact?unreadIncomingCount(account,id,row.sequences??[row.sequence]):Number(unread(account,id,row.sequence));
 };
 return {unreadCount,isUnread:(id:string)=>unreadCount(id)>0,error:summary.error,storageWarning};
}
