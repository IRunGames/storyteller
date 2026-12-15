import { Box } from "@chakra-ui/react";
import { Music } from "lucide-react";

/**
 * What an audio file is drawn with in a list, where a picture's thumbnail
 * would be: a music mark the size of one, so the row reads as audio at a
 * glance. Decoration: the file's name beside it says what it is.
 */
export function AudioFileMark() {
  return (
    <Box
      boxSize="8"
      flexShrink="0"
      rounded="sm"
      bg="bg.muted"
      color="fg.muted"
      display="flex"
      alignItems="center"
      justifyContent="center"
    >
      <Music size={16} />
    </Box>
  );
}
