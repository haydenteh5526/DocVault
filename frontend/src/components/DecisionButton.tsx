import { forwardRef } from 'react'
import { Button, type ButtonProps } from '@/components/ui/button'

/** What the pressed button says while its request runs, on DocBot's card and in the bill's Reminder section. */
export const DECIDING = { approve: 'Saving…', cancel: 'Cancelling…' }
const LABEL = { approve: 'Approve and save', cancel: 'Cancel proposal' }

/** Approve or cancel a proposal. The usual label keeps its space while the request runs, so the width does not jump. */
export const DecisionButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, 'children'> & { decision: keyof typeof LABEL; running: boolean }>(
  ({ decision, running, ...props }, ref) => (
    <Button ref={ref} type="button" size="sm" variant={decision === 'cancel' ? 'outline' : 'default'} {...props}>
      {running ? (
        <span className="relative">
          <span aria-hidden="true" className="invisible">{LABEL[decision]}</span>
          <span className="absolute inset-0 text-center">{DECIDING[decision]}</span>
        </span>
      ) : LABEL[decision]}
    </Button>
  ),
)
DecisionButton.displayName = 'DecisionButton'
