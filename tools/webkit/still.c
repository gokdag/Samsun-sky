// Loaded into the test browser: the calls that hide and hold the real mouse pointer during pointer lock do nothing there.
#include <CoreGraphics/CoreGraphics.h>
static CGError hold(boolean_t connected) { return 0; }
static CGError show(CGDirectDisplayID display) { return 0; }
static CGError warp(CGPoint to) { return 0; }
__attribute__((used, section("__DATA,__interpose"))) static struct { const void *mine, *theirs; } swaps[] = {
  {(const void *)hold, (const void *)CGAssociateMouseAndMouseCursorPosition},
  {(const void *)show, (const void *)CGDisplayHideCursor},
  {(const void *)show, (const void *)CGDisplayShowCursor},
  {(const void *)warp, (const void *)CGWarpMouseCursorPosition},
};
