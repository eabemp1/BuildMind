type Result = {ok:boolean;pending:boolean;message:string};
/** A provider-confirmed scheduling request is not a persisted billing change. */
export function parseBillingChangeResponse(status:number,raw:unknown):Result {
  const body=raw && typeof raw==="object"?raw as Record<string,unknown>:{};
  const message=typeof body.message==="string"&&body.message.trim()?body.message:null;
  if(status===202) {
    if(body.ok===true&&body.providerConfirmed===true&&body.projectionPending===true)
      return {ok:true,pending:true,message:message??"The provider confirmed your scheduling request, but BuildMind is awaiting authoritative confirmation. Your recorded access is unchanged. Do not repeat this request."};
    return {ok:false,pending:false,message:"The billing response could not be confirmed. Contact support rather than repeat this request."};
  }
  if(status<200||status>=300||body.ok!==true||body.projectionPending===true)
    return {ok:false,pending:false,message:typeof body.error==="string"?body.error:"The billing change could not be confirmed. Contact support."};
  return {ok:true,pending:false,message:message??"Billing update confirmed. Review your subscription status."};
}
