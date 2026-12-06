import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

const button = cva('inline-flex min-h-12 items-center justify-center rounded-xl px-4 text-sm font-medium', {
  variants: {
    tone: {
      accent: 'bg-[var(--hj-accent)] text-white',
      quiet: 'bg-stone-800 text-stone-100',
    },
  },
  defaultVariants: { tone: 'accent' },
});

export function Button({
  className,
  tone,
  asChild,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof button> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return <Comp className={cn(button({ tone }), className)} {...props} />;
}
