import * as React from "react";
import { cn } from "@/lib/utils";
import { MagicCard } from "@/components/ui/magic/magic-card";
import { BorderBeam } from "@/components/ui/magic/border-beam";

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  magic?: boolean;
  borderBeam?: boolean;
  beamColor?: string;
}

const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, magic = false, borderBeam = false, beamColor, children, ...props }, ref) => {
    if (magic) {
      return (
        <MagicCard
          className={cn(
            "rounded-xl",
            className,
          )}
          {...(props as any)}
        >
          {children}
        </MagicCard>
      );
    }

    return (
      <div
        ref={ref}
        className={cn(
          "relative rounded-xl border border-border/60 bg-card text-card-foreground shadow-sm transition-all duration-200 ease-out",
          "hover:-translate-y-0.5 hover:border-border hover:shadow-md hover:bg-gradient-to-br hover:from-card hover:via-card hover:to-primary/[0.04]",
          "dark:hover:border-border dark:hover:to-primary/[0.06]",
          className,
        )}
        {...props}
      >
        {borderBeam && (
          <BorderBeam
            size={150}
            duration={8}
            colorFrom={beamColor ?? "#8b5cf6"}
            colorTo={beamColor ?? "#d946ef"}
          />
        )}
        {children}
      </div>
    );
  },
);
Card.displayName = "Card";

const CardHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("flex flex-col space-y-1.5 p-6", className)}
      {...props}
    />
  ),
);
CardHeader.displayName = "CardHeader";

const CardTitle = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("font-semibold leading-none tracking-tight", className)}
      {...props}
    />
  ),
);
CardTitle.displayName = "CardTitle";

const CardDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
CardDescription.displayName = "CardDescription";

const CardContent = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("p-6 pt-0", className)} {...props} />
  ),
);
CardContent.displayName = "CardContent";

const CardFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("flex items-center p-6 pt-0", className)}
      {...props}
    />
  ),
);
CardFooter.displayName = "CardFooter";

const CardAction = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "ml-auto flex items-center gap-2 self-start sm:self-center",
        className,
      )}
      {...props}
    />
  ),
);
CardAction.displayName = "CardAction";

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardDescription,
  CardContent,
  CardAction,
};
