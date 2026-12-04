import type { SVGProps } from "react";

/**
 * A document with a paperclip, the story resources menu's icon. Lucide has
 * neither that nor a PDF icon, so this is two of its own drawn as one: File,
 * the page, with Paperclip inside it at half size, its stroke doubled so the
 * clip's line is as heavy as the page's. Sized and coloured like any Lucide
 * icon: the button around it sets its size, and it draws in currentColor.
 */
export function StoryResourcesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
      <path d="M14 2v5a1 1 0 0 0 1 1h5" />
      <path
        d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"
        transform="translate(6 8) scale(0.5)"
        strokeWidth="3.5"
      />
    </svg>
  );
}
