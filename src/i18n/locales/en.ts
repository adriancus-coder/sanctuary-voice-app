import type { Strings } from '../catalog.ts';

/**
 * English: the base locale. It defines the canonical keys, and the listener app
 * compiles it in, so a label is never a raw key while the chosen language loads.
 */
export const en: Strings = {
  'live': 'Live',
  'device.phone': 'Phone {code}',
  // Choose-language screen (1)
  'choose.listenToTranslation': 'Listen to the translation',
  'choose.headsetNote': 'Put your headphones on. The language you choose stays saved on this phone.',
  // Listen screen (2)
  'listen.heading.on': 'You are hearing the translation',
  'listen.heading.off': 'Sound off',
  'listen.speakingNow': 'The speaker is now speaking {language}',
  'listen.yourLanguage': 'The speaker is speaking your language',
  'listen.waitingPlace': 'Your language starts in a moment: the church is translating into many languages right now.',
  'listen.showText': 'Show the text too',
  'listen.voiceAtSongs': 'Voice for songs',
  'voice.label': 'Voice of the translation',
  'voice.woman': 'Woman',
  'voice.man': 'Man',
  'listen.screenStaysOn': 'The screen stays on and dims by itself, so the sound does not stop.',
  'listen.pause': 'Pause',
  'listen.play': 'Play',
  'action.haveProblem': 'I have a problem',
  // Listen-and-read screen (3)
  'read.listeningIn': 'You are listening in {language}',
  'read.hideText': 'Hide the text',
  'read.smaller': 'Smaller text',
  'read.larger': 'Larger text',
  // Song screen (4)
  'song.label': 'Song',
  'song.next': 'Next: {section}',
  'song.voiceReadsVerses': 'The voice reads the verses — once, at the start of the verse',
  // Waiting screen
  'waiting.heading': 'Starting soon',
  'waiting.note': 'The translation has not started yet. This screen will begin by itself.',
  // Audio needs a tap
  'audio.tapToHear': 'Tap here to hear',
  'headphones.connect': 'Connect headphones to listen',
  'headphones.confirmTitle': 'Put on your headphones',
  'headphones.confirmBody': 'The translation is for your ears only, so it does not disturb the room.',
  'headphones.confirm': 'My headphones are on',
  'headphones.resumes': 'The sound starts by itself when you connect them.',
  // Problem flow
  'problem.heading': 'I have a problem',
  'problem.send': 'Send my phone’s status to the team',
  'problem.sent': 'Sent. The team can see your phone now.',
  'problem.cancel': 'Cancel',
  // Low-bandwidth
  'lowBandwidth.on': 'Low-bandwidth mode is on',
  'audio.reconnecting': 'The sound was interrupted, reconnecting…',

  'msg.fromTeam': 'Message from the team',
  'msg.startAudio': 'Press the button to hear the translation.',
  'msg.volume': 'Turn up the volume of your phone with the buttons on its side.',
  'msg.headphones': 'Check that your headphones are connected to this phone.',
  'msg.ok': 'Got it',
  'error.noConnection': 'No internet connection. It tries again by itself.',
  'error.noChurch': 'There is no church at this address. Check the address or scan the code again.',
  'error.blocked': 'The team has stopped this phone. Please speak to them.',
  'error.full': 'All places for this service are taken. Please ask the team.',
  'error.noAudio': 'The sound is not available right now. Please tell the team.',
  'error.other': 'Something went wrong. It tries again by itself.',
  'error.retry': 'Try again',
  'error.noAddress': "Scan the church's QR code, or open the link the church gave you.",
  'app.android': 'Get the Android app',
  'read.toNewText': 'To the new text',
  'app.loading': 'Loading…',
  'weak.note': 'Weak connection. The sound may break up for a moment.',
  'read.area': 'Text of the service',
  'choose.prompt': 'Choose language',
};
