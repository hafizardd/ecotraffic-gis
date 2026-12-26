import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";

// What a panel shows instead of data: nothing recorded yet, or a failed load.
export default function StateNotice({
  title,
  description,
  action,
  error = false,
  bordered = false,
  className,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  error?: boolean;
  bordered?: boolean;
  className?: string;
}) {
  return (
    <Empty
      role={error ? "alert" : "status"}
      className={cn("min-h-44 bg-surface", bordered && "border-b", className)}
    >
      <EmptyHeader>
        <EmptyTitle className={error ? "text-destructive" : undefined}>
          {title}
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
