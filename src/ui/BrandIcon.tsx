export function BrandIcon({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="32" height="32" rx="6" fill="#1B1D20" stroke="#2D3137" strokeWidth="1" />
      <rect x="12" y="6" width="14" height="16" rx="2.5" fill="#D97736" />
      <rect x="6" y="10" width="14" height="16" rx="2.5" fill="#ECEEF1" />
    </svg>
  );
}
