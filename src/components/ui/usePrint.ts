import { useState } from 'react';

/** 打印本页。有的窗口不支持打印，点了什么都不会发生，这时要说出来 */
export function usePrint() {
  const [blocked, setBlocked] = useState(false);
  const print = () => {
    let opened = false;
    const mark = () => {
      opened = true;
    };
    window.addEventListener('beforeprint', mark, { once: true });
    setBlocked(false);
    window.print();
    window.setTimeout(() => {
      window.removeEventListener('beforeprint', mark);
      setBlocked(!opened);
    }, 700);
  };
  return { print, blocked };
}
