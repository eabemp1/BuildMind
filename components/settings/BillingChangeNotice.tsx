import React from "react";
export default function BillingChangeNotice({message,pending}:{message:string|null;pending:boolean}) {
  return <div role="status" style={{fontSize:13,color:pending?"var(--bm-text2)":"var(--bm-green)",lineHeight:1.6,marginBottom:12}}>
    {pending&&<strong>Awaiting billing confirmation. </strong>}{message??"Review your recorded subscription status before repeating a billing request."}
  </div>;
}
