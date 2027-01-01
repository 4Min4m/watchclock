/** The name as it's written everywhere: one word, no apostrophe. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={className}>
      Watch<span className="text-primary">Clock</span>
    </span>
  );
}
