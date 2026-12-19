import { readMini } from '../src/mini.ts';
import { MiniCard } from './MiniApp.tsx';
import { readVisual } from '../src/visual.ts';
import { VisualCard } from './Visual.tsx';
import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { readFence } from 'libre-intelligent-ui';
import { LibreUI } from 'libre-intelligent-ui/react';
import 'libre-intelligent-ui/style.css';

const plugins = [remarkGfm];
type Props = { children: string; streaming?: boolean };
const Source = React.createContext<Props>({ children: '' });
const components: Components = {
  table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
  a: ({ children, href }) => <a href={href} rel="noreferrer">{children}</a>,
  pre: function CodeBlock({ node, children }) {
    const { children: markdown, streaming } = React.useContext(Source);
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    if (start !== undefined && end !== undefined && node?.position?.start.column === 1) {
      const block = markdown.slice(start, end);
      if (block.startsWith('```dolphin-viz')) {
        const data = readVisual(block);
        return data ? <VisualCard key={block} data={data}/> : <pre>{children}</pre>;
      }
      if (block.startsWith('```dolphin-app')) {
        const app = readMini(block);
        return app ? <MiniCard key={block} app={app}/> : <pre>{children}</pre>;
      }
      const revision = readFence(block, streaming, ['libre-md', 'libre-ui', 'dolphin-ui']);
      if (revision) return <LibreUI key={`${start}:${revision.format ?? 'app'}`} {...revision} locale="ja"/>;
    }
    return <pre>{children}</pre>;
  },
};

export function MarkdownText(props: Props) {
  return <div className="markdown"><Source.Provider value={props}>
    <ReactMarkdown remarkPlugins={plugins} skipHtml components={components}>{props.children}</ReactMarkdown>
  </Source.Provider></div>;
}
