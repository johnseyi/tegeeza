/*
 * Adapted from shadcn/ui (https://ui.shadcn.com) — MIT License,
 * Copyright (c) 2023 shadcn. See THIRD_PARTY_NOTICES.md.
 * Local changes: Polaris-style bevelled buttons (GEN-013 revision): 36 px with a mouse, 44 to
 * 48 px on touch; explicit type="button" default; visible focus ring (WCAG 2.2 AA); press
 * feedback; tokens only. Ranks: primary (one per screen) / secondary (white bevel) / plain.
 */
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md text-sm leading-5 font-semibold",
    "min-w-0 text-center outline-none select-none",
    // Press feedback (emil-design-eng): a subtle, fast scale; never on keyboard focus alone.
    "transition-[background-color,color,box-shadow,transform] duration-150 ease-out active:scale-[0.98]",
    "focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  ].join(" "),
  {
    variants: {
      variant: {
        /** The ONE main action on a screen (deep forest, bevelled). */
        default: "bg-primary text-primary-foreground shadow-button-primary hover:bg-primary-hover",
        /** Second rank: white with a bevelled edge (Polaris "secondary"). */
        secondary: "bg-secondary text-secondary-foreground shadow-button hover:bg-muted",
        /** Kept for compatibility: renders as the secondary style. */
        outline: "bg-secondary text-secondary-foreground shadow-button hover:bg-muted",
        /** Third rank (Polaris "plain"): no ground until hover. */
        ghost: "text-foreground hover:bg-muted-strong",
        /** Destructive: red, only inside a confirmation (never competing at rest). */
        destructive:
          "bg-destructive text-destructive-foreground shadow-button-primary hover:brightness-95",
        link: "text-link underline underline-offset-4 hover:no-underline",
      },
      size: {
        default: "min-h-9 px-3.5 py-1.5 pointer-coarse:min-h-11 pointer-coarse:px-4",
        sm: "min-h-8 px-3 text-[13px] pointer-coarse:min-h-10",
        lg: "min-h-11 px-5 text-[15px] pointer-coarse:min-h-12",
        icon: "size-9 pointer-coarse:size-11",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...(asChild ? {} : { type: type ?? "button" })}
      {...props}
    />
  );
}

export { Button, buttonVariants };
