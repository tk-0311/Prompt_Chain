'use client';
import { useEffect, useState } from 'react';
export default function Theme() {
  const [theme,setTheme] = useState('system');
  useEffect(() => { setTheme(localStorage.getItem('prompt-studio-theme') ?? 'system'); }, []);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme; };
    apply(); media.addEventListener('change',apply); return () => media.removeEventListener('change',apply);
  },[theme]);
  return <label className="theme-control"><span aria-hidden="true">◐</span><select aria-label="Color theme" value={theme} onChange={e => {setTheme(e.target.value);localStorage.setItem('prompt-studio-theme',e.target.value);}}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>;
}
