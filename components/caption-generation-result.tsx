'use client';
/* eslint-disable @next/next/no-img-element -- Private source image has a signed URL. */
import type { StudioCaptionResult } from '@/lib/studio-caption-media';
import { CopyTextButton } from './run-card';
export default function CaptionGenerationResult({result,publishing,onPublish}:{result:StudioCaptionResult;publishing:boolean;onPublish:(index:number)=>void}){
  const names=['Dry humor','Wholesome humor','Absurd humor'];const published=result.publishedId??result.draft.published_generation_id;
  if(published)return <section className="panel caption-generation-result"><h3>Published to HumorProject Personal</h3>{result.draft.image_url&&<img className="caption-result-photo" src={result.draft.image_url} alt="Photo for your published caption"/>}<p className="output-text">{result.publishedCaption}</p><p className="meta">The draft and its other options have been removed.</p>{result.publishedUrl&&<a className="text-button" href={result.publishedUrl} target="_blank" rel="noreferrer">View published caption ↗</a>}</section>;
  return <section className="panel caption-generation-result" aria-label="Generated caption media">
    <h3>{result.chain.name}</h3><p className="meta">One source photo · Nine caption options · Revision {result.chain.revision}</p>
    {result.draft.image_url?<a href={result.draft.image_url} target="_blank" rel="noreferrer"><img className="caption-result-photo" src={result.draft.image_url} alt="Source photo for the generated captions"/></a>:<p>Source photo unavailable. Captions are saved below.</p>}
    {published&&<p role="status" className="success">Published to HumorProject Personal. {result.publishedUrl && <a className="text-button" href={result.publishedUrl} target="_blank" rel="noreferrer">View published caption ↗</a>}</p>}
    {names.map((name,group)=><section key={name}><h4>{name}</h4><ol>{result.draft.captions.slice(group*3,group*3+3).map((caption,index)=><li key={index}><p className="output-text">{caption}</p><div className="actions"><CopyTextButton text={caption}/><button className="secondary small" disabled={publishing||!!published} onClick={()=>onPublish(group*3+index)}>{publishing?'Publishing…':'Publish this caption'}</button></div></li>)}</ol></section>)}
    <details className="response-prompts"><summary>View every step response</summary>{result.responses.map(response=><section key={response.position}><h4>{response.position+1}. {response.title}</h4><p className="meta">{response.model} · {(response.duration_ms/1000).toFixed(1)}s</p><pre className="output-text">{response.text}</pre></section>)}</details>
  </section>;
}
