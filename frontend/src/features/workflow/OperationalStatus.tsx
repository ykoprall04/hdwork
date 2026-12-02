import {activeDurationTone,workDuration,type Work,type Feedback} from './model';
export function WorkTimer({order,now,accent=false}:{order:Work;now:number;accent?:boolean}){
 const label=workDuration(order,now);
 const tone=accent?activeDurationTone(order,now):undefined;
 return tone?<span className="op-duration" data-tone={tone}>{label}</span>:<>{label}</>;
}
export function FeedbackStatus({feedback}:{feedback?:Feedback|null}){return <p className="mt-1 text-[10px] text-muted-foreground" title={feedback?.errorCode||undefined}>Feedback Telegram terakhir: {feedback?feedback.status==='TIDAK_PASTI'?'TIDAK PASTI - perlu tinjauan':feedback.status:'Belum ada pengiriman tercatat'}</p>;}
