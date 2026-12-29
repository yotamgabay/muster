"use client";
import { CopyButton } from "@/app/standup/copy";
import { useStrings } from "@/components/strings";

/**
 * A message that may carry facts: the first paragraph is the sentence and shows at once; the rest (the address, the
 * status, what the server said, what to try) sits under Details, with a button that copies the whole message.
 */
export function Explain({ text }: { text: string }) {
  const strings = useStrings();
  const [sentence, ...facts] = text.split("\n\n");
  const details = facts.join("\n\n");
  return (
    <>
      {sentence}
      {details && (
        <details className="mt-1 text-dim">
          <summary className="cursor-pointer">{strings.ask.details}</summary>
          <pre className="mt-1 font-sans break-words whitespace-pre-wrap">{details}</pre>
          <CopyButton
            text={text}
            label={strings.update.copyDetails}
            done={strings.ask.copied}
            failed={strings.ask.noCopy}
          />
        </details>
      )}
    </>
  );
}
