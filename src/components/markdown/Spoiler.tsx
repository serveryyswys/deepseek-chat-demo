import { memo, useState } from 'react'

/** 挡板：默认遮住文字，点一下才显示 */
export const Spoiler = memo(function Spoiler({ value }: { value: string }) {
  const [shown, setShown] = useState(false)
  return (
    <button
      type="button"
      className={shown ? 'ds-spoiler ds-spoiler-shown' : 'ds-spoiler'}
      aria-expanded={shown}
      onClick={() => setShown((prev) => !prev)}
    >
      {value}
    </button>
  )
})
