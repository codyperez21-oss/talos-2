export function BrandMark() {
  return (
    <span className="mark-lock" aria-hidden="true">
      <img className="brand-mark" src={`${import.meta.env.BASE_URL}logo-mark.svg`} width={36} height={36} alt="" />
    </span>
  )
}
