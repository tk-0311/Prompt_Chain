import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Prompt Studio · The Humor Project', description: 'Build prompt chains, connect ideas, and generate media. A superadmin workspace for The Humor Project.' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning><body><script dangerouslySetInnerHTML={{__html:`try{var t=localStorage.getItem('prompt-studio-theme')||'system';document.documentElement.dataset.theme=t==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t}catch(e){}`}} />{children}</body></html>;
}
