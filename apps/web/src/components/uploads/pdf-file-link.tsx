import { Image, chakra } from "@chakra-ui/react";
import { FileText } from "lucide-react";

type Props = {
  /** The PDF's address. */
  url: string;
  /** The file's name, for the link's own. */
  label: string;
  /** A picture of its first page; null or absent for none. */
  previewUrl?: string | null;
};

/**
 * What a PDF is drawn with in a list, where a picture's thumbnail would be:
 * its first page at that size, or a document mark without one. Pressing it
 * opens the file in the browser's own viewer, in a new tab, as its card on
 * the library page does.
 */
export function PdfFileLink({ url, label, previewUrl }: Props) {
  return (
    <chakra.a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Open ${label}`}
      boxSize="8"
      flexShrink="0"
      rounded="sm"
      overflow="hidden"
      bg="bg.muted"
      color="fg.muted"
      display="flex"
      alignItems="center"
      justifyContent="center"
    >
      {previewUrl ? (
        <Image src={previewUrl} alt="" w="full" h="full" objectFit="cover" />
      ) : (
        <FileText size={16} aria-hidden />
      )}
    </chakra.a>
  );
}
