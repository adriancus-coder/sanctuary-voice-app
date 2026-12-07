# Listening samples

One 60-second MP3 per engine and target language, translated speech only, all
cut from the same source window:

- `gemini-nb.mp3`, `gemini-en.mp3`, `gemini-ro.mp3`, `gemini-ru.mp3`
- `azure-nb.mp3`, `azure-en.mp3`, `azure-ro.mp3`, `azure-ru.mp3`

Produced by

```bash
npm run engine-test -- --audio <service.wav> --targets nb,en,ro,ru --samples-dir docs/samples --sample-start 30 --sample-seconds 60
```

None are committed yet: the engine test has not been run live (no engine keys
and no recording were available when this branch was created). Only translated
speech is ever committed here, never the source recording of a service.
