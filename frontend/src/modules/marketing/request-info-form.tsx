// review:unreviewed

import { SendIcon } from 'lucide-react';
import { type SubmitEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { useCreateSubmissionMutation } from '~/modules/submissions/query';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '~/modules/ui/input-group';
import { cn } from '~/utils/cn';

export function RequestInfoForm() {
  const { t } = useTranslation();
  const [isDirty, setIsDirty] = useState(false);

  const { mutate: createSubmission, isPending } = useCreateSubmissionMutation();

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();

    const form = event.currentTarget;
    const email = new FormData(form).get('email')?.toString().trim().toLowerCase();
    if (!email) return;
    createSubmission(
      { email, kind: 'info', message: null },
      {
        onSuccess: () => {
          toaster.success(t('c:success.request_info'));
          form.reset();
          setIsDirty(false);
        },
      },
    );
  };

  return (
    <form onSubmit={handleSubmit}>
      {/* The footer band stays dark in both themes: the field reads the dark tokens and native colors. It turns solid once
          focused, filled or autofilled: only an opaque fill can cover a browser's autofill paint. */}
      <InputGroup className="dark focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-6 focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-white/22 focus-ring:has-[[data-slot=input-group-control]:focus-visible]:ring-offset-0 has-autofill:bg-background has-[input:not(:placeholder-shown)]:bg-background focus-within:bg-background mt-6 h-14 overflow-hidden rounded-2xl border-white/55 bg-white/10 scheme-dark ring-6 ring-white/12 backdrop-blur-md transition focus-within:border-white/85 focus-within:ring-white/22">
        <InputGroupInput
          type="email"
          name="email"
          placeholder={t('c:placeholder.your_input', { inputLabel: t('c:email') })}
          autoComplete="email"
          aria-label={t('c:request_info_email')}
          required
          onChange={(event) => setIsDirty(event.target.value !== '')}
          // Paints over the browser's autofill fill in the field's own color; the group's overflow clips it to the rounded edge
          className="text-foreground py-4 pl-6 text-base/6 placeholder:text-white/72 autofill:shadow-[inset_0_0_0_1000px_var(--background)]"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            type="submit"
            variant={isDirty ? 'default' : 'ghost'}
            aria-label={t('c:request_info')}
            className={cn('mr-0.5 size-10 rounded-[10px]', !isDirty && 'text-white')}
          >
            {isPending ? <Spinner size="sm" noDelay className="text-current" /> : <SendIcon className="size-4" />}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
