export function emailReady(){return Boolean(process.env.RESEND_API_KEY?.trim()&&process.env.RESET_EMAIL_FROM?.trim());}
export async function sendEmail(email,subject,text){
 if(!emailReady())throw Object.assign(new Error('Configure RESEND_API_KEY e RESET_EMAIL_FROM.'),{code:'EMAIL_NOT_CONFIGURED'});
 let response;
 try{response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.RESET_EMAIL_FROM,to:[email],subject,text}),signal:AbortSignal.timeout(10000)});}catch{throw Object.assign(new Error('Não foi possível conectar ao Resend.'),{code:'EMAIL_NETWORK'});}
 if(!response.ok)throw Object.assign(new Error('Resend recusou o envio.'),{code:`RESEND_HTTP_${response.status}`});
 return true;
}
