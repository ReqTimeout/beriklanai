import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { ShimmerButton } from "@/components/ui/magic/shimmer-button";
import { PulsatingButton } from "@/components/ui/magic/pulsating-button";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0 outline-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 active:bg-primary/95",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        outline:
          "border border-input bg-background shadow-sm hover:bg-accent hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground shadow-sm hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
        success:
          "bg-success text-success-foreground shadow-sm hover:bg-success/90",
        warning:
          "bg-warning text-warning-foreground shadow-sm hover:bg-warning/90",
        shimmer:
          "relative overflow-hidden border border-white/10 text-white shadow-lg",
        pulsate:
          "relative overflow-hidden text-white shadow-lg",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md px-3 text-xs has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
  shimmer?: boolean;
  shimmerColor?: string;
  shimmerBackground?: string;
  pulsate?: boolean;
  pulsateColor?: string;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      loading,
      shimmer = false,
      shimmerColor,
      shimmerBackground,
      pulsate = false,
      pulsateColor,
      children,
      disabled,
      ...props
    },
    ref
  ) => {
    // Shimmer variant
    if (shimmer || variant === "shimmer") {
      return (
        <ShimmerButton
          ref={ref}
          shimmerColor={shimmerColor ?? "#ffffff"}
          background={shimmerBackground ?? "linear-gradient(135deg, #7c3aed, #2563eb)"}
          className={cn(
            "rounded-md text-sm font-medium",
            size === "sm" && "h-8 px-3 text-xs",
            size === "lg" && "h-10 px-6",
            className,
          )}
          disabled={disabled || loading}
          {...(props as any)}
        >
          {loading ? (
            <>
              <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
              {children}
            </>
          ) : (
            children
          )}
        </ShimmerButton>
      );
    }

    // Pulsate variant
    if (pulsate || variant === "pulsate") {
      return (
        <PulsatingButton
          ref={ref}
          pulseColor={pulsateColor}
          className={cn(
            "rounded-md text-sm font-medium",
            size === "sm" && "h-8 px-3 text-xs",
            size === "lg" && "h-10 px-6",
            className,
          )}
          disabled={disabled || loading}
          {...(props as any)}
        >
          {loading ? (
            <>
              <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
              {children}
            </>
          ) : (
            children
          )}
        </PulsatingButton>
      );
    }

    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {loading ? (
          <>
            <span className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
            {children}
          </>
        ) : (
          children
        )}
      </Comp>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
