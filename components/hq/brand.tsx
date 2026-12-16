export function Brand({ className = "" }: { className?: string }) {
  return (
    <span className={`text-lg font-semibold tracking-tight ${className}`}>
      Odysense <span className="serif aurora-text">HQ</span>
    </span>
  );
}
