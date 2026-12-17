import { useEffect, useRef, useState } from 'react';

/** 把内容存成文件，交给浏览器下载 */
export function saveFile(content: BlobPart, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  // 立刻释放的话，有的浏览器还没来得及读到内容
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** 下载并说明存成了什么：浏览器的下载提示不显眼，有的窗口甚至没有 */
export function useSaveFile() {
  const [savedName, setSavedName] = useState('');
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const save = (content: BlobPart, fileName: string, type = 'text/html;charset=utf-8') => {
    saveFile(content, fileName, type);
    setSavedName(fileName);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSavedName(''), 8000);
  };
  return { save, savedName };
}
