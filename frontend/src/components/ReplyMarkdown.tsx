import Markdown from 'react-markdown'

/**
 * DocBot's reply. A reply can repeat a document or a model's words, so react-markdown shows any HTML as text and
 * drops links that run code. Pictures are left as their words: loading one would tell its address what was asked.
 */
export function ReplyMarkdown({ children }: { children: string }) {
  return (
    <Markdown
      className="prose prose-sm dark:prose-invert max-w-none prose-p:my-1.5 prose-li:my-0.5 prose-ul:my-1.5 prose-ol:my-1.5 prose-headings:my-2 prose-strong:text-foreground"
      components={{ img: ({ alt }) => <>{alt}</> }}
    >
      {children}
    </Markdown>
  )
}
