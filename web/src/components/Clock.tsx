import { useEffect, useState } from 'react';

function nowText(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return pad(now.getMonth() + 1) + '/' + pad(now.getDate()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
}

/** 首页右上角时钟：和 App 一样「月/日 时:分:秒」。 */
export function Clock(): JSX.Element {
  const [text, setText] = useState(nowText);

  useEffect(() => {
    const timer = window.setInterval(() => setText(nowText()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return <span className="clock">{text}</span>;
}
