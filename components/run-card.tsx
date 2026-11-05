'use client';

/* eslint-disable @next/next/no-img-element -- Storage images use short-lived signed URLs. */
import { useEffect, useState } from 'react';
import RunManagementDialog from './run-management-dialog';
import { buildPrompt, type Media, type Run } from '@/lib/domain';

const date = (value: string) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const seconds = (value: number) => `${(value / 1000).toFixed(1)}s`;

export function CopyTextButton({ text, label = 'response' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timeout);
  }, [copied]);
  async function copy() {
    setError('');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError('Copy failed. Select the response text to copy it.');
    }
  }
  return <span className="response-copy">
    <button className="text-button" type="button" onClick={copy} aria-label={`Copy ${label}`}>{copied ? 'Copied ✓' : 'Copy text'}</button>
    <span className="response-copy-feedback" role="status">{error || (copied ? 'Text copied.' : '')}</span>
  </span>;
}

function RunImage({ media, alt, source = false }: { media: Media & { unavailable?: boolean }; alt: string; source?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const unavailable = media.unavailable || !media.url || failedUrl === media.url;
  return <figure className={`response-image${source ? ' response-source-image' : ''}`}>
    {unavailable ? <div className="response-media-unavailable"><span aria-hidden="true">▧</span><span>{source ? 'Source image unavailable' : 'Image unavailable'}</span></div> : <a href={media.url} target="_blank" rel="noreferrer">
      <img src={media.url} alt={alt} onError={() => setFailedUrl(media.url ?? null)} />
      {!source && <span>Open image ↗</span>}
    </a>}
  </figure>;
}

export default function RunCard({ run, onResume, busy, onChanged, onDeleted }: { run: Run; onResume: (run: Run) => void; busy: boolean; onChanged?: (run:Run)=>void; onDeleted?: (id:string)=>void }) {
  const [dialog,setDialog]=useState<'edit'|'delete'|null>(null);
  const outputs = [...run.prompt_chain_run_steps].sort((a, b) => a.position - b.position);
  const latest = outputs.at(-1);
  const canResume = run.status !== 'completed' && run.next_step < run.steps.length;
  return <article className="run-card response-run-card">
    <header>
      <div>
        <div className="run-heading"><h3>{run.display_name??run.chain_name}</h3><span className={`status ${run.status}`}>{run.status === 'running' ? 'In progress' : run.status}</span></div>
        <p className="meta">{date(run.created_at)} <span>·</span> Revision {run.chain_revision} <span>·</span> {outputs.length}/{run.steps.length} steps completed</p>
      </div>
      {canResume && <button className="secondary small" type="button" disabled={busy} onClick={() => onResume(run)}>{run.status === 'running' && busy ? 'Running…' : run.status === 'failed' ? 'Retry step' : 'Resume run'} ↗</button>}
    </header>
    {onChanged&&onDeleted&&<div className="actions run-management-actions"><button className="secondary small" disabled={busy||!run.edit_revision} onClick={()=>setDialog('edit')}>Edit run</button><button className="text-button danger-text" disabled={busy||!run.edit_revision} onClick={()=>setDialog('delete')}>Delete run</button></div>}
    {dialog&&onChanged&&onDeleted&&<RunManagementDialog run={run} deleting={dialog==='delete'} onClose={()=>setDialog(null)} onChanged={onChanged} onDeleted={onDeleted}/>}
    {run.notes&&<div className="input-summary"><b>NOTES</b>{run.notes}</div>}
    {run.input_media.length > 0 && <div className="response-source-strip"><span className="section-label">SOURCE IMAGE</span><div>{run.input_media.map(media => <RunImage key={media.path} media={media} alt="Source image for this run" source />)}</div></div>}
    {run.input_text && <p className="input-summary"><b>STARTING TEXT</b>{run.input_text}</p>}
    {run.error && <p className="error" role="alert">{run.next_step < run.steps.length ? `Step ${run.next_step + 1}: ` : ''}{run.error}</p>}
    {latest ? <div className="final-output response-latest">
      <div className="response-section-heading"><span className="section-label">{run.status === 'completed' ? 'FINAL RESULT' : 'LATEST COMPLETED RESULT'}</span>{latest.text && <CopyTextButton text={latest.text} label="latest completed response" />}</div>
      <p className="response-result-caption">Step {latest.position + 1} · {latest.title}</p>
      {latest.text && <div className="output-text">{latest.text}</div>}
      {latest.media.length > 0 && <div className="response-image-grid">{latest.media.map(media => <RunImage key={media.path} media={media} alt={`Generated by ${latest.title}`} />)}</div>}
      {!latest.text && !latest.media.length && <p className="response-empty">No text or image response was recorded for this completed step.</p>}
    </div> : <p className="awaiting" role="status">{run.status === 'running' ? <><span className="spinner" />Waiting for the first completed response…</> : run.status === 'failed' ? 'No completed responses were recorded before this failure.' : run.status === 'completed' ? 'This run completed without any recorded responses.' : 'No responses yet. Resume this run to start the first step.'}</p>}
    <section className="response-steps" aria-label="Responses from each step">
      <div className="response-steps-heading"><h4>Step responses</h4><span>{outputs.length} completed</span></div>
      {run.steps.map((step, index) => {
        const output = outputs.find(item => item.position === index);
        const previous = outputs.filter(item => item.position < index);
        const disabled = step.enabled === false && !output;
        const failed = !output && !disabled && run.status === 'failed' && index === run.next_step;
        const running = !output && !disabled && run.status === 'running' && index === run.next_step;
        const state = output ? 'completed' : disabled ? 'disabled' : failed ? 'failed' : running ? 'running' : 'pending';
        return <section className="response-step" key={step.id} aria-labelledby={`response-step-${run.id}-${step.id}`}>
          <header className="response-step-heading">
            <span className="trace-number">{index + 1}</span>
            <div><h5 id={`response-step-${run.id}-${step.id}`}>{step.title}</h5><p className="response-step-meta">{step.model_name ?? step.model}{step.provider && <> · {step.provider}</>} <span>· {step.include_image ? 'Image + text input' : 'Text input'} · {step.output_type === 'image' ? 'Image + text output' : 'Text output'}</span></p></div>
            <span className={`status ${state}`}>{running ? 'In progress' : state}{output ? ` · ${seconds(output.duration_ms)}` : ''}</span>
          </header>
          {output ? <div className="response-step-body">
            <div className="response-section-heading"><span className="section-label">{output.text ? 'TEXT RESPONSE' : 'RESPONSE'}</span>{output.text && <CopyTextButton text={output.text} label={`response from step ${index + 1}`} />}</div>
            {output.text && <div className="output-text">{output.text}</div>}
            {output.media.length > 0 && <div className="response-image-grid">{output.media.map(media => <RunImage key={media.path} media={media} alt={`Image response from step ${index + 1}`} />)}</div>}
            {!output.text && !output.media.length && <p className="response-empty">No text or image response was recorded for this completed step.</p>}
          </div> : <p className={`response-step-empty${failed ? ' response-step-failed' : ''}`}>
            {disabled ? 'This step was disabled and did not run.' : failed ? 'This step failed. No completed response was recorded.' : running ? 'This step is in progress. Its response will appear when it completes.' : run.status === 'failed' ? 'This step did not run because an earlier step failed.' : 'This step has not run yet.'}
          </p>}
          <details className="response-prompts">
            <summary>Prompts and input settings</summary>
            <div>
              <h6>Prompt template</h6><pre>{step.prompt}</pre>
              <h6>{output || failed ? 'Rendered prompt' : 'Prompt preview'}</h6>
              <p>{output ? 'Reconstructed from the saved template, starting text, and earlier completed responses. Image attachments are listed separately.' : failed ? 'Reconstructed from the saved template and earlier completed responses. A provider request is not confirmed for this failed step.' : 'Preview using responses completed so far. This step has not been sent; the prompt can change as earlier steps finish.'}</p>
              <pre>{buildPrompt(step, run.input_text, previous)}</pre>
              <p>{step.include_image ? 'Includes the original source image.' : 'Does not include the original source image.'} {previous.at(-1)?.media.length ? 'Also receives images from the preceding completed step.' : ''}</p>
            </div>
          </details>
        </section>;
      })}
    </section>
  </article>;
}
