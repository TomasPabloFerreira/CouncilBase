export function Notice({ children }: { children: React.ReactNode }) {
  return children ? (
    <p
      role="alert"
      className="my-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive-foreground"
    >
      {children}
    </p>
  ) : null;
}
