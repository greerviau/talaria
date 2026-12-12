import base64
import mimetypes
from pathlib import Path

from gateway.platforms.base import cache_media_bytes
from gateway.platforms.event import MessageType, clean_attachment_filename

from .protocol import MAX_FILES_BYTES
from .transport import Rejected


def encode_files(paths):
    files = []
    remaining = MAX_FILES_BYTES
    for path, filename in paths:
        path = Path(path)
        if not path.is_file() or path.stat().st_size > remaining:
            raise Rejected("Missing file or attachments exceed the size limit")
        with path.open("rb") as stream:
            data = stream.read(remaining + 1)
        remaining -= len(data)
        if remaining < 0:
            raise Rejected("Attachments exceed the size limit")
        name = clean_attachment_filename(filename or path.name) or "file"
        files.append(
            {
                "name": name,
                "mime": mimetypes.guess_type(name)[0] or "application/octet-stream",
                "data": base64.b64encode(data).decode("ascii"),
            }
        )
    return files


def receive_files(event, files):
    remaining = MAX_FILES_BYTES
    for file in files:
        data = base64.b64decode(file["data"], validate=True)
        remaining -= len(data)
        if remaining < 0:
            raise Rejected("Attachments exceed the size limit")
        name = clean_attachment_filename(file["name"]) or "file"
        media = cache_media_bytes(data, filename=name, mime_type=file["mime"])
        if media is None:
            raise Rejected("Invalid image")
        event.media_urls.append(media.path)
        event.media_types.append(media.media_type)
        event.media_text_inlined.append(False)
        event.media_filenames.append(name)
        if event.message_type == MessageType.TEXT or media.kind == "image":
            event.message_type = (
                MessageType.PHOTO if media.kind == "image" else MessageType(media.kind)
            )
