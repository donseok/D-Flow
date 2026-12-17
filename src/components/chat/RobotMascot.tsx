// AI 어시스턴트 마스코트 — D-Flow 코발트 블루(#2456E6) + 밝은 슬레이트 톤에 맞춘 로봇 얼굴 SVG.
// 크기는 className(h-_, w-_)으로 조절하고 label 은 호출자가 준다(ASSISTANT_NAME.ko).
export function RobotMascot({ className, label }: { className?: string; label: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} role="img" aria-label={label} fill="none">
      {/* 안테나 */}
      <path d="M24 9.5V5.5" stroke="#7F8CA0" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="24" cy="4" r="2.7" fill="#2456E6" />
      <circle cx="23.1" cy="3.3" r="0.95" fill="#EAF0FF" />
      {/* 옆 볼트(귀) */}
      <rect x="3.6" y="20" width="4.8" height="9.2" rx="2.4" fill="#CBD5E1" />
      <rect x="39.6" y="20" width="4.8" height="9.2" rx="2.4" fill="#CBD5E1" />
      {/* 머리 그림자 + 본체 */}
      <rect x="8" y="10.5" width="32" height="29" rx="10.5" fill="#DCE3EE" />
      <rect x="8" y="9.5" width="32" height="29" rx="10.5" fill="#F4F6FA" stroke="#E1E6EE" strokeWidth="1.2" />
      {/* 상단 하이라이트(광택) */}
      <ellipse cx="24" cy="14.6" rx="9.5" ry="2.4" fill="#FFFFFF" opacity="0.85" />
      {/* 얼굴 바이저(스크린) */}
      <rect x="11.5" y="17.5" width="25" height="11" rx="5.5" fill="#101828" />
      {/* 눈 + 하이라이트 */}
      <ellipse cx="19" cy="23" rx="2.4" ry="2.9" fill="#60A5FA" />
      <ellipse cx="29" cy="23" rx="2.4" ry="2.9" fill="#60A5FA" />
      <circle cx="19.9" cy="21.8" r="0.9" fill="#FFFFFF" />
      <circle cx="29.9" cy="21.8" r="0.9" fill="#FFFFFF" />
      {/* 볼터치 */}
      <ellipse cx="15" cy="32.6" rx="1.9" ry="1.2" fill="#2456E6" opacity="0.22" />
      <ellipse cx="33" cy="32.6" rx="1.9" ry="1.2" fill="#2456E6" opacity="0.22" />
      {/* 미소 */}
      <path d="M20.8 32.5q3.2 2.6 6.4 0" stroke="#2456E6" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}
