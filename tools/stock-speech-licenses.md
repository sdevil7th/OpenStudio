# Offline stock speech

OpenStudio ships a Python adapter. Choosing **Install stock voices** downloads
one platform wheel from [espeakng-loader 0.2.4](https://pypi.org/project/espeakng-loader/0.2.4/).
Only its speech library and language data are extracted. The wheel and the
extracted files are verified against pinned SHA-256 digests. No speech text or
recording is sent to the download service.

The [eSpeak NG engine](https://github.com/espeak-ng/espeak-ng/tree/1.52.0)
is distributed by its maintainers under the
[GNU General Public License, version 3 or later](https://github.com/espeak-ng/espeak-ng/blob/1.52.0/COPYING).
See the [loader source and packaging](https://github.com/thewh1teagle/espeakng-loader)
and upstream language data notices for individual terms. OpenStudio does not
bundle or redistribute a compiled engine or voice data with the installer.
The stock voices use generic synthetic timbres. They require no reference audio.
