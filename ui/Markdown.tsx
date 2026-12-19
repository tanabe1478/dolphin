import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { readFence } from 'libre-intelligent-ui';
import { LibreUI, type Snapshot } from 'libre-intelligent-ui/react';
import 'libre-intelligent-ui/style.css';

const plugins = [remarkGfm];
export type LiveFrames = Map<number, Snapshot>;
type Props = { children: string; streaming?: boolean; frames?: LiveFrames };
const Source = React.createContext<Props>({ children: '' });
const components: Components = {
  table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
  a: ({ children, href }) => <a href={href} rel="noreferrer">{children}</a>,
  pre: function CodeBlock({ node, children }) {
    const { children: markdown, streaming, frames } = React.useContext(Source);
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    if (start !== undefined && end !== undefined && node?.position?.start.column === 1) {
      const revision = readFence(markdown.slice(start, end), streaming, ['libre-md', 'libre-ui', 'dolphin-ui']);
      if (revision) return <LibreUI key={`${start}:${revision.format ?? 'app'}`} {...revision} locale="ja"
        restore={frames?.get(start)} onSnapshot={streaming && frames ? frame => frames.set(start, frame) : undefined}/>;
    }
    return <pre>{children}</pre>;
  },
};

export function MarkdownText(props: Props) {
  return <div className="markdown"><Source.Provider value={props}>
    <ReactMarkdown remarkPlugins={plugins} skipHtml components={components}>{props.children}</ReactMarkdown>
  </Source.Provider></div>;
}
