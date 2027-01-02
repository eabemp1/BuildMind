/** Client-safe presentation contract only; an eligible option still needs the
 * authoritative checkout quote/commitment endpoint. No credentials or prices. */
export type CheckoutOptionState="check"|"test"|"paused"|"unavailable";
export type CheckoutAvailability={paystack:CheckoutOptionState;polar:"check"|"test"|"unavailable"};
const states=new Set(["check","test","paused","unavailable"]);
export function parseCheckoutAvailability(value:unknown):CheckoutAvailability|null {
 if(!value||typeof value!=="object"||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(v.ok!==true||!states.has(String(v.paystack))||!["check","test","unavailable"].includes(String(v.polar))
  ||typeof v.paystack!=="string"||typeof v.polar!=="string")return null;
 return {paystack:v.paystack as CheckoutOptionState,polar:v.polar as CheckoutAvailability["polar"]};
}
export const canCheckCheckout=(state:CheckoutOptionState|undefined)=>state==="check"||state==="test";
