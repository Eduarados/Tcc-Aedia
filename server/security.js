// Bounded process-local limiter. Deploy one replica or replace with a shared limiter.
export function rateLimit(max, windowMs, keyFn = req => req.ip || "unknown") {
  const buckets = new Map();
  return (req,res,next)=>{
    const now=Date.now(), key=keyFn(req);
    if(buckets.size>=10000){for(const [k,v] of buckets)if(v.until<=now)buckets.delete(k);}
    if(!buckets.has(key)&&buckets.size>=10000)return res.status(429).json({message:"Muitas solicitações. Tente novamente mais tarde."});
    let current=buckets.get(key);
    if(!current||current.until<=now){current={count:0,until:now+windowMs};buckets.set(key,current);}
    if(current.count>=max){res.set("Retry-After",String(Math.ceil((current.until-now)/1000)));return res.status(429).json({message:"Muitas tentativas. Aguarde alguns minutos."});}
    current.count++;next();
  };
}
