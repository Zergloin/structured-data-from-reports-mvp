// The same illustration stays mounted as the puppy lifts its head and settles back.
export function Puppy() {
  return (
    <svg
      className="puppy"
      viewBox="0 0 124 90"
      aria-hidden="true"
      focusable="false"
      stroke="#442f36"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g
        className="pup-dream"
        fill="none"
        stroke="var(--accent)"
        strokeWidth="2.9"
      >
        <path d="M17 33h6l-6 7h6" />
        <path d="M8 16h9L8 26h9" />
      </g>
      <path
        fill="#486bb8"
        stroke="#293d70"
        d="M9 65Q7 54 28 55L99 53Q117 53 116 68T96 83Q55 88 23 82Q7 80 9 65Z"
      />
      <path
        fill="#88a8ef"
        stroke="#334f90"
        strokeWidth="2"
        d="M10 63Q10 51 39 51L96 52Q116 52 115 63C113 76 16 79 10 63Z"
      />
      <path
        fill="none"
        stroke="#d7e5ff"
        strokeWidth="1.6"
        strokeDasharray="4 5"
        d="M14 71Q48 84 111 71"
      />
      <g className="pup-tail">
        <path
          fill="#db8542"
          d="M92 54Q107 51 108 35C111 25 123 31 120 46Q118 63 98 67Z"
        />
        <path
          stroke="none"
          fill="#fff1d2"
          d="M109 37C111 24 123 33 118 46Q115 40 109 40Z"
        />
      </g>
      <g className="pup-back">
        <path
          fill="#f3ae5e"
          d="M38 61C40 36 58 26 82 30Q106 33 106 54Q106 70 86 69L48 69Z"
        />
        <path
          stroke="none"
          fill="#ffcf82"
          d="M63 37Q83 24 98 43Q84 36 63 44Z"
        />
        <path fill="#e69a4d" d="M85 67Q71 57 84 49Q93 44 99 53Q104 67 90 69Z" />
        <path fill="#fff0d6" d="M74 69Q72 60 82 60Q92 61 91 69Q90 73 74 69Z" />
      </g>
      <path fill="#fff0d6" d="M29 40Q51 54 70 39L72 66L31 66Z" />
      <path fill="#477ad7" d="M32 46L70 41L68 51Q50 60 32 54Z" />
      <circle cx="51" cy="56" r="4.3" fill="#ffcf54" strokeWidth="2" />
      <g fill="#fff3dc">
        <path d="M21 71C17 59 34 56 41 65Q47 75 29 74Q23 74 21 71Z" />
        <path d="M54 72C49 63 62 56 71 63Q82 76 62 75Q57 75 54 72Z" />
      </g>
      <path
        fill="none"
        stroke="#b37a55"
        strokeWidth="1.7"
        d="M27 73l.5-4m6 5v-4m27 4l.5-4m6 4v-4"
      />
      <g className="pup-head">
        <path
          fill="#f5b261"
          d="M21 29Q23 8 45 8Q69 6 73 30Q77 51 48 52C27 53 16 48 21 29Z"
        />
        <path
          fill="#c77439"
          d="M28 13C21 8 6 29 11 39Q14 46 21 42C30 37 32 18 28 13Z"
        />
        <path
          fill="#c77439"
          d="M62 13Q69 9 78 22C92 42 79 51 69 40Q58 24 62 13Z"
        />
        <path
          fill="#ffedd0"
          stroke="none"
          d="M33 35C44 30 36 15 44 15C51 15 45 30 57 35Q70 46 49 51Q21 52 28 40Z"
        />
        <path
          fill="none"
          stroke="#fff1d1"
          strokeWidth="3"
          d="M32 21l3-1m17 0 3 1"
        />
        <path d="M27 36l4 1m27-1 4-1" stroke="#e58652" strokeWidth="4" />
        <path
          className="pup-shut"
          fill="none"
          strokeWidth="3"
          d="M27 29q4 6 10 0m14 0q5 6 10 0"
        />
        <g className="pup-awake">
          <g fill="#322531" stroke="none">
            <ellipse cx="32" cy="29" rx="4.2" ry="5.2" />
            <ellipse cx="56" cy="29" rx="4.2" ry="5.2" />
            <circle cx="31" cy="27.5" r="1.6" fill="white" />
            <circle cx="55" cy="27.5" r="1.6" fill="white" />
          </g>
          <path fill="#ff9190" strokeWidth="2" d="M39 43C39 56 49 56 49 43Z" />
        </g>
        <path fill="none" strokeWidth="2.2" d="M44 38v3m-7 0q3 5 7 0q4 5 7 0" />
        <path
          fill="#332535"
          stroke="none"
          d="M38 36C37 31 51 31 50 36Q44 45 38 36Z"
        />
        <path stroke="#ad9391" strokeWidth="1.6" d="M41 35h3" />
      </g>
    </svg>
  );
}
