"use client";
import React, { useEffect, useState, useMemo } from "react";
import DOMPurify from "isomorphic-dompurify";
import Link from "next/link";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import Turnstile from "@/components/Turnstile";
import { API_BASE_URL as API } from "@/lib/config";
import { demoteRichTextH1 } from "@/lib/htmlHeadings";

interface C { id:number; name:string; content:string; parent_id:number|null; created_at:string; replies:C[]; }

interface BlogDetailClientProps { slug: string; initialData?: any; articleUrl?: string; }

const fmt=(iso?:string|null)=>{if(!iso)return"";const d=new Date(iso);return d.toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"});};
const A=({n,s=40}:{n:string;s?:number})=><div style={{width:s,height:s,borderRadius:"50%",background:"#0a1628",display:"flex",alignItems:"center",justifyContent:"center",color:"#fff",fontSize:s>36?16:12,fontWeight:700,flexShrink:0}}>{(n||"A").charAt(0).toUpperCase()}</div>;
// "Read this article with AI" — opens each assistant with the article URL
// preloaded via its standard prefilled-prompt query param.
const AI_PROMPT=(u:string)=>encodeURIComponent(`Read this article: ${u}`);
const AI_READERS:{name:string;vb:string;d:string;fr?:boolean;href:(u:string)=>string}[]=[
  {name:"ChatGPT", vb:"0 0 24 24", d:"M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z", href:(u)=>`https://chatgpt.com/?q=${AI_PROMPT(u)}`},
  {name:"Claude", vb:"0 0 24 24", d:"m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z", href:(u)=>`https://claude.ai/new?q=${AI_PROMPT(u)}`},
  {name:"Gemini", vb:"0 0 24 24", d:"M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81", href:(u)=>`https://gemini.google.com/app?q=${AI_PROMPT(u)}`},
  {name:"Perplexity", vb:"0 0 24 24", d:"M22.3977 7.0896h-2.3106V.0676l-7.5094 6.3542V.1577h-1.1554v6.1966L4.4904 0v7.0896H1.6023v10.3976h2.8882V24l6.932-6.3591v6.2005h1.1554v-6.0469l6.9318 6.1807v-6.4879h2.8882V7.0896zm-3.4657-4.531v4.531h-5.355l5.355-4.531zm-13.2862.0676 4.8691 4.4634H5.6458V2.6262zM2.7576 16.332V8.245h7.8476l-6.1149 6.1147v1.9723H2.7576zm2.8882 5.0404v-3.8852h.0001v-2.6488l5.7763-5.7764v7.0111l-5.7764 5.2993zm12.7086.0248-5.7766-5.1509V9.0618l5.7766 5.7766v6.5588zm2.8882-5.0652h-1.733v-1.9723L13.3948 8.245h7.8478v8.087z", href:(u)=>`https://www.perplexity.ai/search?q=${AI_PROMPT(u)}`},
  {name:"Copilot", vb:"0 0 1322.9 1147.5", d:"m711.19 265.2c-27.333 0-46.933 3.07-58.8 9.33 27.067-80.267 47.6-210.13 168-210.13 114.93 0 108.4 138.27 157.87 200.8zm107.33 112.93c-35.467 125.2-70 251.2-110.13 375.33-12.133 36.4-45.733 61.6-84 61.6h-136.27c9.3333-14 16.8-28.933 21.467-45.733 35.467-125.07 70-251.07 110.13-375.33 12.133-36.4 45.733-61.6 84-61.6h136.27c-9.3333 14-16.8 28.934-21.467 45.734m-316.13 704.8c-114.93 0-108.4-138.13-157.87-200.67h267.07c27.467 0 47.067-3.07 58.8-9.33-27.067 80.266-47.6 210-168 210m777.47-758.93h0.93c-32.667-38.266-82.267-57.866-146.67-57.866h-36.4c-34.533-2.8-65.333-26.134-76.533-58.8l-36.4-103.6c-21.463-61.737-80.263-103.74-145.73-103.74h-475.07c-175.6 0-251.2 225.07-292.27 361.33-38.267 127.07-126 341.73-24.267 462.13 46.667 55.067 116.67 57.867 183.07 57.867 34.533 2.8 65.333 26.133 76.533 58.8l36.4 103.6c21.467 61.733 80.267 103.73 145.6 103.73h475.2c175.47 0 251.07-225.07 292.27-361.33 30.8-100.8 68.133-224.93 66.267-324.8 0-50.534-11.2-100-42.933-137.33", href:(u)=>`https://copilot.microsoft.com/?q=${AI_PROMPT(u)}`},
  {name:"Grok", vb:"0 0 36 36", fr:true, d:"M0 7.71428C0 3.4538 3.4538 0 7.71429 0H28.2857C32.5462 0 36 3.4538 36 7.71429V28.2857C36 32.5462 32.5462 36 28.2857 36H7.71428C3.4538 36 0 32.5462 0 28.2857V7.71428ZM7.00488 14.6445L18.0771 30.4574H22.9984L11.9258 14.6445H7.00488ZM7 30.4575L11.9226 23.4272L14.3848 26.944L11.9246 30.4575H7ZM24.1238 6L15.6143 18.1529L18.0765 21.6693L29.0483 6H24.1238ZM25.0156 30.457V13.5188L29.0496 7.75793V30.457H25.0156Z", href:(u)=>`https://grok.com/?q=${AI_PROMPT(u)}`},
];
const Sk=({h,w="100%",mb=0,d="0s"}:{h:number;w?:string;mb?:number;d?:string})=><div style={{height:h,width:w,background:"#e2e8f0",borderRadius:h>30?8:6,marginBottom:mb,animation:`blog-skeleton-pulse 1.6s ease-in-out infinite`,animationDelay:d}}/>;
const In=({p,v,onChange,t="text",r=1}:{p:string;v:string;onChange:(v:string)=>void;t?:string;r?:number})=>{
  const base={width:"100%",padding:"12px 16px",borderRadius:10,border:"1px solid #e2e8f0",fontSize:14,outline:"none",fontFamily:"inherit",marginBottom:10};
  return t==="textarea"?<textarea placeholder={p} value={v} onChange={e=>onChange(e.target.value)} rows={r} style={{...base as any,resize:"vertical",marginBottom:12}}/>:
  <input type={t} placeholder={p} value={v} onChange={e=>onChange(e.target.value)} style={base as any}/>;
};

export default function BlogDetailClient({ slug, initialData, articleUrl }: BlogDetailClientProps){
  const [data,setData]=useState<any>(initialData||null);const [load,setLoad]=useState(!initialData);
  const [comments,setComments]=useState<C[]>([]);const [ratings,setRatings]=useState<any>(null);const [related,setRelated]=useState<any[]>([]);
  const [name,setName]=useState("");const [email,setEmail]=useState("");const [body,setBody]=useState("");const [replyTo,setReplyTo]=useState<number|null>(null);
  const [rVal,setRVal]=useState(0);const [rHover,setRHover]=useState(0);const [rName,setRName]=useState("");const [rReview,setRReview]=useState("");
  const [toast,setToast]=useState<{msg:string;type:string}|null>(null);
  const [turnstileToken,setTurnstileToken]=useState<string>("");

  useEffect(()=>{
    if(!slug)return;
    // If we already have server-fetched initialData, skip the duplicate post
    // fetch and only load the secondary data (comments, ratings, related).
    // Client-side view beacon: counts real visitors (deduped per IP+post on the
    // backend) and feeds the admin analytics chart. Fires exactly once per mount.
    const pingView=(postId:number)=>{fetch(`${API}/blogs/${postId}/view`,{method:"POST"}).catch(()=>{});};
    if(initialData){
      if(initialData.detail){window.location.href="/";return;}
      const d=initialData;
      pingView(d.post.id);
      fetch(`${API}/blogs/${d.post.id}/comments`).then(r=>r.json()).then(c=>setComments(c.items||[]));
      fetch(`${API}/blogs/${d.post.id}/ratings`).then(r=>r.json()).then(rt=>setRatings(rt));
      fetch(`${API}/blogs?status=published&category_id=${d.post.category_id}&limit=4`).then(r=>r.json()).then(rel=>setRelated((rel.items||[]).filter((p:any)=>p.id!==d.post.id).slice(0,3)));
      return;
    }
    fetch(`${API}/blogs/slug/${slug}`).then(r=>r.json()).then(d=>{if(d.detail){window.location.href="/";return;}setData(d);setLoad(false);pingView(d.post.id);fetch(`${API}/blogs/${d.post.id}/comments`).then(r=>r.json()).then(c=>setComments(c.items||[]));fetch(`${API}/blogs/${d.post.id}/ratings`).then(r=>r.json()).then(rt=>setRatings(rt));fetch(`${API}/blogs?status=published&category_id=${d.post.category_id}&limit=4`).then(r=>r.json()).then(rel=>setRelated((rel.items||[]).filter((p:any)=>p.id!==d.post.id).slice(0,3)));}).catch(()=>{setLoad(false);window.location.href="/";});
  },[slug,initialData]);

  const T=(msg:string,type="success")=>{setToast({msg,type});setTimeout(()=>setToast(null),3000);};

  const postCmt=async(parentId:number|null=null)=>{if(!data)return;if(!name.trim()||!body.trim()){T("Please fill name and comment.","error");return;}if(!turnstileToken){T("Please complete the captcha.","error");return;}const res=await fetch(`${API}/blogs/${data.post.id}/comments`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:name.trim(),email:email.trim()||null,content:body.trim(),parent_id:parentId,turnstile_token:turnstileToken})});if(res.ok){setBody("");setReplyTo(null);T("Comment posted!");const c=await fetch(`${API}/blogs/${data.post.id}/comments`).then(r=>r.json());setComments(c.items||[]);}else T("Failed to post comment.","error");};
  const postRate=async()=>{if(!data||rVal<1){T("Select a star rating.","error");return;}const res=await fetch(`${API}/blogs/${data.post.id}/ratings`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:rName.trim()||null,rating:rVal,review:rReview.trim()||null})});if(res.ok){const rt=await res.json();setRatings((p:any)=>({...p,average:rt.average,count:rt.count}));setRVal(0);setRReview("");setRName("");T("Thank you!");}else T("Failed.","error");};
  const react=async(type:string)=>{if(!data)return;const res=await fetch(`${API}/blogs/${data.post.id}/reactions`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({reaction_type:type})});if(res.ok){const d2=await res.json();setData((p:any)=>p?{...p,reactions:d2.breakdown}:null);}};

  const postContent=data?.post?.content;
  const safeContent=useMemo(()=>demoteRichTextH1(DOMPurify.sanitize(postContent||"",{ALLOWED_TAGS:["p","br","hr","span","div","h1","h2","h3","h4","h5","h6","strong","b","em","i","u","s","sub","sup","small","ul","ol","li","blockquote","pre","code","a","img","table","thead","tbody","tr","th","td","figure","figcaption"],ALLOWED_ATTR:["href","title","target","rel","src","alt","width","height","loading","fetchpriority","style","class","colspan","rowspan"],ALLOW_DATA_ATTR:false})),[postContent]);

  if(load)return<div style={{minHeight:"100vh",background:"#fff"}}><PublicNavbar/><div style={{maxWidth:1200,margin:"0 auto",padding:"120px 24px 60px"}}><Sk h={520} mb={32}/><Sk h={36} w="70%" mb={16} d="0.1s"/><Sk h={18} w="40%" mb={40} d="0.2s"/><Sk h={14} w="100%" mb={10} d="0.3s"/><Sk h={14} w="96%" mb={10} d="0.35s"/><Sk h={14} w="92%" mb={10} d="0.4s"/></div></div>;
  if(!data)return null;

  const post=data.post;const author=data.author;const avg=data.rating.average;
  const reacts=[{k:"clap",l:"Clap",i:"👏"},{k:"like",l:"Like",i:"👍"},{k:"love",l:"Love",i:"❤️"},{k:"fire",l:"Fire",i:"🔥"},{k:"rocket",l:"Rocket",i:"🚀"}];
  const S=({f,s=20}:{f:boolean;s?:number})=><svg width={s} height={s} viewBox="0 0 24 24" fill={f?"#f59e0b":"#e2e8f0"}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>;
  const btn={background:"#0a1628",color:"#fff",fontSize:14,fontWeight:700,padding:"12px 28px",borderRadius:999,border:"none",cursor:"pointer",transition:"all 0.2s ease"};

  return(
    <div style={{minHeight:"100vh",background:"#f8fafc",fontFamily:"'Inter','Segoe UI',system-ui,sans-serif"}}>
      <PublicNavbar/>
      {toast&&<div style={{position:"fixed",top:90,right:20,zIndex:9999,background:toast.type==="success"?"#0a1628":"#e63946",color:"#fff",padding:"12px 20px",borderRadius:10,fontSize:14,fontWeight:700,boxShadow:"0 8px 24px rgba(0,0,0,0.2)",animation:"toastSlideDown 0.3s ease"}}>{toast.msg}</div>}

      {/* HERO */}
      <div className="blog-hero" style={{position:"relative",width:"100%",height:"clamp(360px,50vw,560px)",overflow:"hidden",background:"#0a1628"}}>
        {post.featured_image?(
          <img src={post.featured_image} alt={post.title} loading="eager" fetchPriority="high" style={{width:"100%",height:"100%",objectFit:"cover",opacity:0.3}}/>
        ):null}
        <div style={{position:"absolute",inset:0,background:"linear-gradient(to bottom, rgba(10,22,40,0.7) 0%, rgba(10,22,40,0.88) 50%, rgba(10,22,40,0.97) 100%)"}}/>
        <div style={{position:"absolute",inset:0,display:"flex",flexDirection:"column",justifyContent:"flex-end",padding:"0 24px clamp(32px,6vw,64px)",maxWidth:900,margin:"0 auto",width:"100%",boxSizing:"border-box"}}>
          {post.category_name&&<span style={{alignSelf:"flex-start",background:"#e63946",color:"#fff",fontSize:11,fontWeight:700,padding:"4px 12px",borderRadius:999,textTransform:"uppercase",letterSpacing:0.5,marginBottom:14,boxShadow:"0 2px 8px rgba(0,0,0,0.2)"}}>{post.category_name}</span>}
          <h1 style={{fontSize:"clamp(24px,4.5vw,44px)",fontWeight:800,color:"#fff",lineHeight:1.15,marginBottom:16,letterSpacing:-0.6,textShadow:"0 2px 12px rgba(0,0,0,0.4)"}}>{post.title}</h1>
          {/* Read this article with AI — sits directly under the title */}
          <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:8,marginBottom:16}}>
            <span style={{fontSize:12,fontWeight:700,color:"rgba(255,255,255,0.75)",letterSpacing:0.3,display:"flex",alignItems:"center",gap:6}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l1.9 5.8 5.8 1.9-5.8 1.9L12 17.4l-1.9-5.8-5.8-1.9 5.8-1.9z"/><path d="M19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z"/></svg>
              Read this article with AI
            </span>
            {AI_READERS.map(ai=>(
              <a
                key={ai.name}
                href={ai.href(articleUrl||(typeof window!=="undefined"?window.location.href:""))}
                target="_blank"
                rel="noopener noreferrer"
                style={{display:"inline-flex",alignItems:"center",gap:6,padding:"4px 12px",borderRadius:999,background:"rgba(255,255,255,0.12)",border:"1px solid rgba(255,255,255,0.22)",color:"#fff",fontSize:12,fontWeight:600,textDecoration:"none",backdropFilter:"blur(4px)",transition:"all 0.2s ease"}}
                onMouseEnter={e=>{e.currentTarget.style.background="#e63946";e.currentTarget.style.borderColor="#e63946";}}
                onMouseLeave={e=>{e.currentTarget.style.background="rgba(255,255,255,0.12)";e.currentTarget.style.borderColor="rgba(255,255,255,0.22)";}}
              >
                <svg width={14} height={14} viewBox={ai.vb} fill="currentColor" style={{flexShrink:0}} aria-hidden="true"><path d={ai.d} fillRule={ai.fr?"evenodd":undefined} clipRule={ai.fr?"evenodd":undefined}/></svg>
                {ai.name}
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M7 17L17 7M7 7h10v10"/></svg>
              </a>
            ))}
          </div>
          <div style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:"8px 20px",marginBottom:4}}>
            <span style={{fontSize:13,color:"rgba(255,255,255,0.85)",display:"flex",alignItems:"center",gap:6}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="2"><path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10z"/></svg>
              {fmt(post.published_at)}
            </span>
            <span style={{fontSize:13,color:"rgba(255,255,255,0.85)",display:"flex",alignItems:"center",gap:6}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="2"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>
              {post.reading_time||1} min read
            </span>
            <span style={{fontSize:13,color:"rgba(255,255,255,0.85)",display:"flex",alignItems:"center",gap:6}}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(255,255,255,0.7)" strokeWidth="2"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>
              {post.views||0} views
            </span>
            <span style={{fontSize:13,color:"rgba(255,255,255,0.85)",display:"flex",alignItems:"center",gap:6}}>
              {author?.profile_image
                ?<img src={author.profile_image} alt={author.name||"Author"} loading="lazy" style={{width:22,height:22,borderRadius:"50%",objectFit:"cover",border:"1px solid rgba(255,255,255,0.4)",flexShrink:0}} onError={e=>{e.currentTarget.style.display="none";}}/>
                :<A n={author?.name||"A"} s={22}/>}
              {author?.name||"Team IINM"}
            </span>
          </div>
        </div>
      </div>

      {/* TWO COLUMN */}
      <div className="blog-layout" style={{maxWidth:1200,margin:"0 auto",padding:"40px 24px 60px",display:"grid",gridTemplateColumns:"1fr 340px",gap:40}}>
        {/* LEFT */}
        <div>
          <article className="blog-content" dangerouslySetInnerHTML={{__html:safeContent}} style={{marginBottom:32}}/>

          {post.tags&&<div style={{display:"flex",flexWrap:"wrap",gap:8,marginBottom:32}}>{post.tags.split(",").map((t:string)=><span key={t} style={{background:"rgba(10,22,40,0.05)",color:"#475569",fontSize:13,fontWeight:600,padding:"6px 14px",borderRadius:999,border:"1px solid rgba(10,22,40,0.08)"}}>#{t.trim()}</span>)}</div>}

          <div style={{display:"flex",gap:16,alignItems:"center",padding:20,borderRadius:14,background:"#fff",border:"1px solid #e2e8f0",marginBottom:32,boxShadow:"0 2px 8px rgba(10,22,40,0.04)"}}>
            {author?.profile_image?<img src={author.profile_image} alt={author.name} loading="lazy" style={{width:60,height:60,borderRadius:"50%",objectFit:"cover",border:"2px solid #e2e8f0",flexShrink:0}} onError={e=>{e.currentTarget.style.display="none";}}/>:<A n={author?.name||"A"} s={60}/>}
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:16,fontWeight:700,color:"#0a1628",marginBottom:4}}>{author?.name||"Team IINM"}</div>
              <div style={{fontSize:13,color:"#64748b",lineHeight:1.5}}>{author?.bio||"Passionate educator and tech writer sharing insights on AI, programming, and the future of learning."}</div>
              <div style={{fontSize:12,color:"#e63946",fontWeight:700,marginTop:6}}>{author?.post_count||0} Published Articles</div>
            </div>
          </div>

          {related.length>0&&<div style={{marginBottom:32}}>
            <h3 style={{fontSize:20,fontWeight:800,color:"#0a1628",marginBottom:16}}>Related Articles</h3>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(200px,1fr))",gap:16}}>
              {related.map((p:any)=>(<Link key={p.id} href={`/blog/${p.slug}`} style={{textDecoration:"none",color:"inherit"}}>
                <article style={{borderRadius:12,overflow:"hidden",border:"1px solid #e2e8f0",background:"#fff",boxShadow:"0 2px 8px rgba(10,22,40,0.04)",transition:"transform 0.25s ease,box-shadow 0.25s ease"}} onMouseEnter={e=>{e.currentTarget.style.transform="translateY(-4px)";e.currentTarget.style.boxShadow="0 10px 24px rgba(10,22,40,0.08)";}} onMouseLeave={e=>{e.currentTarget.style.transform="translateY(0)";e.currentTarget.style.boxShadow="0 2px 8px rgba(10,22,40,0.04)";}}>
                  <div style={{height:120,background:p.featured_image?"none":"#f1f5f9",overflow:"hidden"}}>
                    {p.featured_image?<img src={p.featured_image} alt={p.title} loading="lazy" style={{width:"100%",height:"100%",objectFit:"cover"}}/>:<div style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center"}}><span style={{fontSize:24,opacity:0.12}}>📝</span></div>}
                  </div>
                  <div style={{padding:14}}>
                    <h4 style={{fontSize:14,fontWeight:700,color:"#0a1628",lineHeight:1.35,marginBottom:6,display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden"}}>{p.title}</h4>
                    <div style={{fontSize:11,color:"#94a3b8"}}>{fmt(p.published_at)} · {p.reading_time||1} min</div>
                  </div>
                </article>
              </Link>))}
            </div>
          </div>}
        </div>

        {/* RIGHT SIDEBAR */}
        <div style={{position:"sticky",top:100,alignSelf:"start",display:"flex",flexDirection:"column",gap:24}}>

          <div style={{padding:20,borderRadius:14,background:"#fff",border:"1px solid #e2e8f0",boxShadow:"0 2px 8px rgba(10,22,40,0.04)"}}>
            <div style={{fontSize:14,fontWeight:700,color:"#0a1628",marginBottom:12}}>Reactions</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
              {reacts.map(r=>(<button key={r.k} onClick={()=>react(r.k)} style={{display:"flex",alignItems:"center",gap:4,padding:"6px 12px",borderRadius:999,border:"1px solid #e2e8f0",background:"#f8fafc",cursor:"pointer",fontSize:13,fontWeight:600,color:"#334155",transition:"all 0.2s ease"}} onMouseEnter={e=>{e.currentTarget.style.borderColor="#e63946";e.currentTarget.style.color="#e63946";}} onMouseLeave={e=>{e.currentTarget.style.borderColor="#e2e8f0";e.currentTarget.style.color="#334155";}}><span style={{fontSize:16}}>{r.i}</span><span>{r.l}</span>{data.reactions[r.k]?<span style={{background:"#0a1628",color:"#fff",fontSize:10,fontWeight:700,padding:"1px 6px",borderRadius:999}}>{data.reactions[r.k]}</span>:null}</button>))}
            </div>
          </div>

          <div style={{padding:20,borderRadius:14,background:"#fff",border:"1px solid #e2e8f0",boxShadow:"0 2px 8px rgba(10,22,40,0.04)"}}>
            <div style={{fontSize:14,fontWeight:700,color:"#0a1628",marginBottom:10}}>Ratings & Reviews</div>
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
              <span style={{fontSize:32,fontWeight:800,color:"#0a1628",lineHeight:1}}>{avg.toFixed(1)}</span>
              <div><div style={{display:"flex",gap:2}}>{[1,2,3,4,5].map(s=><S key={s} f={s<=Math.round(avg)}/>)}</div><div style={{fontSize:12,color:"#64748b",marginTop:2}}>{data.rating.count} rating{data.rating.count!==1?"s":""}</div></div>
            </div>
            <div style={{marginBottom:14}}>
              {[5,4,3,2,1].map(star=>{const count=data.rating.distribution[star]||0;const barPct=data.rating.count?(count/data.rating.count)*100:0;return(
                <div key={star} style={{display:"flex",alignItems:"center",gap:6,marginBottom:4}}>
                  <span style={{fontSize:11,fontWeight:600,color:"#475569",width:12,textAlign:"right"}}>{star}</span>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="#f59e0b"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  <div style={{flex:1,height:6,background:"#f1f5f9",borderRadius:3,overflow:"hidden"}}><div style={{width:`${barPct}%`,height:"100%",background:"#f59e0b",borderRadius:3,transition:"width 0.5s ease"}}/></div>
                </div>
              );})}
            </div>
            {ratings?.items?.length>0&&<div style={{marginBottom:14,paddingBottom:12,borderBottom:"1px solid #f1f5f9"}}>
              {ratings.items.slice(0,2).map((r:any)=>(
                <div key={r.id} style={{marginBottom:10}}>
                  <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:3}}>
                    <A n={r.name||"U"} s={24}/>
                    <span style={{fontSize:12,fontWeight:700,color:"#0a1628"}}>{r.name||"User"}</span>
                    <div style={{display:"flex",gap:1}}>{[1,2,3,4,5].map((s:number)=><svg key={s} width="10" height="10" viewBox="0 0 24 24" fill={s<=r.rating?"#f59e0b":"#e2e8f0"}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>)}</div>
                  </div>
                  {r.review&&<p style={{fontSize:12,color:"#475569",lineHeight:1.5,margin:0}}>{r.review}</p>}
                </div>
              ))}
            </div>}
            <div style={{fontSize:13,fontWeight:700,color:"#0a1628",marginBottom:8}}>Rate this article</div>
            <div style={{display:"flex",gap:4,marginBottom:10}}>
              {[1,2,3,4,5].map(s=>(<button key={s} onMouseEnter={()=>setRHover(s)} onMouseLeave={()=>setRHover(0)} onClick={()=>setRVal(s)} style={{background:"none",border:"none",cursor:"pointer",padding:0}}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill={s<=(rHover||rVal)?"#f59e0b":"#e2e8f0"} style={{transition:"fill 0.15s ease"}}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              </button>))}
            </div>
            <In p="Your name" v={rName} onChange={setRName}/>
            <In p="Review (optional)" v={rReview} onChange={setRReview} t="textarea" r={2}/>
            <button onClick={postRate} style={{...btn,padding:"10px 20px",fontSize:13}} onMouseEnter={e=>e.currentTarget.style.background="#e63946"} onMouseLeave={e=>e.currentTarget.style.background="#0a1628"}>Submit Rating</button>
          </div>

          <div style={{padding:20,borderRadius:14,background:"#fff",border:"1px solid #e2e8f0",boxShadow:"0 2px 8px rgba(10,22,40,0.04)"}}>
            <div style={{fontSize:14,fontWeight:700,color:"#0a1628",marginBottom:10}}>Comments ({data.comment_count})</div>
            {comments.length===0&&<p style={{fontSize:13,color:"#94a3b8",marginBottom:12}}>No comments yet.</p>}
            <div style={{marginBottom:14,maxHeight:320,overflowY:"auto"}}>
              {comments.map(c=>(
                <div key={c.id} style={{padding:"10px 0",borderBottom:"1px solid #f1f5f9"}}>
                  <div style={{display:"flex",gap:8}}>
                    <A n={c.name} s={28}/>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:2}}><span style={{fontSize:12,fontWeight:700,color:"#0a1628"}}>{c.name}</span><span style={{fontSize:10,color:"#94a3b8"}}>{fmt(c.created_at)}</span></div>
                      <p style={{fontSize:13,color:"#475569",lineHeight:1.5,margin:0}}>{c.content}</p>
                      <button onClick={()=>setReplyTo(replyTo===c.id?null:c.id)} style={{background:"none",border:"none",color:"#e63946",fontSize:11,fontWeight:600,cursor:"pointer",padding:0,marginTop:4}}>{replyTo===c.id?"Cancel":"Reply"}</button>
                      {replyTo===c.id&&<div style={{marginTop:8,padding:12,background:"#f8fafc",borderRadius:10}}>
                        <In p="Your name" v={name} onChange={setName}/>
                        <In p="Write reply..." v={body} onChange={setBody} t="textarea" r={2}/>
                        <button onClick={()=>postCmt(c.id)} style={{background:"#0a1628",color:"#fff",fontSize:12,fontWeight:700,padding:"8px 16px",borderRadius:999,border:"none",cursor:"pointer"}}>Post Reply</button>
                      </div>}
                      {c.replies?.length>0&&<div style={{marginTop:8,paddingLeft:10,borderLeft:"2px solid #f1f5f9"}}>{c.replies.map((rep:any)=>(
                        <div key={rep.id} style={{padding:"6px 0"}}>
                          <div style={{display:"flex",alignItems:"center",gap:6,marginBottom:2}}><A n={rep.name} s={22}/><span style={{fontSize:12,fontWeight:700,color:"#0a1628"}}>{rep.name}</span><span style={{fontSize:10,color:"#94a3b8"}}>{fmt(rep.created_at)}</span></div>
                          <p style={{fontSize:12,color:"#475569",lineHeight:1.5,margin:0}}>{rep.content}</p>
                        </div>
                      ))}</div>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div style={{padding:12,borderRadius:10,background:"#f8fafc",border:"1px solid #f1f5f9"}}>
              <div style={{fontSize:13,fontWeight:700,color:"#0a1628",marginBottom:8}}>Leave a comment</div>
              <In p="Name *" v={name} onChange={setName}/>
              <In p="Email (optional)" v={email} onChange={setEmail} t="email"/>
              <In p="Your thoughts..." v={body} onChange={setBody} t="textarea" r={3}/>
              <Turnstile onToken={setTurnstileToken} style={{marginBottom:10}}/>
              <button onClick={()=>postCmt(null)} style={{...btn,padding:"10px 20px",fontSize:13}} onMouseEnter={e=>e.currentTarget.style.background="#e63946"} onMouseLeave={e=>e.currentTarget.style.background="#0a1628"}>Post</button>
            </div>
          </div>
        </div>
      </div>

      <PublicFooter/>

      <style>{`
        @keyframes toastSlideDown { from { transform: translateY(-110%); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
        .blog-content { font-size: 17px; line-height: 1.8; color: #334155; }
        .blog-content h1,.blog-content h2,.blog-content h3,.blog-content h4 { color: #0a1628; font-weight: 800; margin-top: 32px; margin-bottom: 16px; line-height: 1.3; }
        .blog-content h2 { font-size: 28px; } .blog-content h3 { font-size: 22px; }
        .blog-content p { margin-bottom: 20px; }
        .blog-content ul,.blog-content ol { margin-bottom: 20px; padding-left: 24px; }
        .blog-content li { margin-bottom: 8px; }
        .blog-content blockquote { border-left: 4px solid #e63946; padding: 16px 20px; margin: 24px 0; background: #f8fafc; border-radius: 0 10px 10px 0; font-style: italic; color: #475569; }
        .blog-content img { max-width: 100%; border-radius: 12px; margin: 20px 0; }
        .blog-content a { color: #e63946; text-decoration: none; font-weight: 600; }
        .blog-content a:hover { text-decoration: underline; }
        .blog-content pre { background: #0a1628; color: #e2e8f0; padding: 16px; border-radius: 10px; overflow-x: auto; font-size: 14px; margin: 20px 0; }
        .blog-content code { background: rgba(10,22,40,0.06); padding: 2px 6px; border-radius: 4px; font-size: 14px; color: #e63946; }
        .blog-content pre code { background: none; color: inherit; padding: 0; }
        .blog-content table { width: 100%; border-collapse: collapse; margin: 20px 0; }
        .blog-content th,.blog-content td { border: 1px solid #e2e8f0; padding: 10px 14px; text-align: left; }
        .blog-content th { background: #f8fafc; font-weight: 700; color: #0a1628; }
        @media(max-width:980px){ .blog-content h2 { font-size: 22px; } .blog-content h3 { font-size: 18px; } .blog-content { font-size: 15px; }
          .blog-layout { grid-template-columns: 1fr !important; gap: 32px !important; }
          .blog-hero { height: clamp(300px,60vw,420px) !important; }
        }
      `}</style>
    </div>
  );
}
