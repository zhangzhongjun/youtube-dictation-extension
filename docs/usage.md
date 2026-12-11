# User guide

See the [quick start](../README.md#quick-start) to install the extension. Open an ordinary YouTube watch page with captions, then open **YouTube Dictation** from Chrome's toolbar or Extensions menu.

## Subtitles

- Toggle the extension's subtitles in the Chrome popup or with **YD** next to YouTube's **CC** button.
- English is the default study language. Choose a different **Study track** in the popup. A **Second line** can use another available track or YouTube's caption translation when offered.
- A dotted underline marks estimated word timing. Turn off **Estimated timing** to highlight words only when reliable timings are available. Captions remain visible if word highlighting is unavailable.
- Use the popup's **Settings** to change appearance, subtitle delay, word highlighting, practice speed, answer comparison, and typing sounds. The popup and practice panel share locally saved settings.

## Practice

**Dictation** plays one line with the captions hidden, pauses, and focuses the answer field. The panel confirms how many opening words match. Press **Enter** to check the line. A passing answer plays the next line. **Reveal** shows the answer, along with the second subtitle line if enabled. **Resume dictation** in the popup returns to saved progress past the first line.

**Typing Practice** shows the original text and checks characters as you type. Correct a wrong character at the caret to continue. Matching ignores case, spaces, and punctuation. The next line starts when the text matches and the current line finishes. Toggle key, error, and completion tones with **Typing sounds**.

| Action                             | Shortcut                                                                    |
| ---------------------------------- | --------------------------------------------------------------------------- |
| Replay without clearing your draft | **↑** in the answer field                                                   |
| Replay outside the field           | **Control+Shift+R** on macOS, **Alt+R** elsewhere                           |
| Previous, next, or skip            | **P**, **N**, or **S** with **Control+Shift** on macOS or **Alt** elsewhere |
| Exit practice                      | **Escape**                                                                  |

Plain **Space** types normally in the field. Change the letter bindings under **Settings → Practice shortcuts** in the practice panel.

In normal and theater modes, the panel sits below the player and scrolls if needed. In YouTube fullscreen, it moves inside the player. **Light** and **Dark** change the popup and practice panel without changing video caption colors.

## When captions or timing look wrong

- If captions do not load, check that the video offers captions or **Show transcript**, then use **Retry** in the Chrome popup. Refresh YouTube after loading or rebuilding the extension.
- When timed text is unavailable, the extension can use YouTube's transcript rows instead. Turning on YouTube's **CC** while watching can improve row boundaries or provide completed lines to practice when the transcript is unavailable. Videos with no accessible captions are not supported.
- If Typing Practice cuts a line in the wrong place, choose **Copy segmentation log** before moving on. It copies the video link, nearby captions, and expected and actual pause times, but never what you typed. Review the log before sharing, especially if the video is sensitive. The extension does not upload it.
