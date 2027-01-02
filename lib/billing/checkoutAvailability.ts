/** Read-only presentation contract. A state never authorizes payment. */
export type CheckoutOptionState="check"|"test"|"paused"|"unavailable";
export type CheckoutAvailability={paystack:CheckoutOptionState;polar:"check"|"test"|"unavailable";paystackCard?:CheckoutOptionState;paystackMomo?:CheckoutOptionState};
const states=new Set(["check","test","paused","unavailable"]);
const valid=(x:unknown):x is CheckoutOptionState=>typeof x==="string"&&states.has(x);
export const canCheckCheckout=(state:CheckoutOptionState|undefined)=>state==="check"||state==="test";
export function parseCheckoutAvailability(value:unknown):CheckoutAvailability|null {
 if(!value||typeof value!=="object"||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(v.ok!==true||!valid(v.paystack)||typeof v.polar!=="string"||!["check","test","unavailable"].includes(v.polar))return null;
 const extra=v.paystackCard!==undefined||v.paystackMomo!==undefined;
 if(extra&&(!valid(v.paystackCard)||!valid(v.paystackMomo)))return null;
 // Older production endpoint supports card only, never infer MoMo.
 if(extra){
  const card=v.paystackCard as CheckoutOptionState,momo=v.paystackMomo as CheckoutOptionState;
  if((canCheckCheckout(card)||canCheckCheckout(momo))!==canCheckCheckout(v.paystack)||
   [card,momo].some(s=>canCheckCheckout(s)&&s!==v.paystack))return null;
  return {paystack:v.paystack,polar:v.polar as CheckoutAvailability["polar"],paystackCard:card,paystackMomo:momo};
 }
 return {paystack:v.paystack,polar:v.polar as CheckoutAvailability["polar"]};
}
