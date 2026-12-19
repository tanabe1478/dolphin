import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const plugins = [remarkGfm];

export function MarkdownText({ children }: { children: string }) {
  return <div className="markdown">
    <ReactMarkdown remarkPlugins={plugins} skipHtml components={{
      table: ({ children }) => <div className="table-scroll"><table>{children}</table></div>,
      a: ({ children, ...props }) => <a {...props} rel="noreferrer">{children}</a>,
    }}>{children}</ReactMarkdown>
  </div>;
}
