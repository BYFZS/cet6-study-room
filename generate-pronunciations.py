import argparse
import io
import json
import re
import piper
import shutil
import tempfile
from pathlib import Path
import wave

from lameenc import Encoder
from piper import PiperVoice, SynthesisConfig

parser = argparse.ArgumentParser(description="Generate the CET6 bundled English pronunciations.")
parser.add_argument("model", type=Path, help="Path to the Piper voice model (with its JSON config).")
parser.add_argument("accent", choices=["en-US", "en-GB"])
parser.add_argument("--examples", action="store_true", help="Generate the full example sentence for every term.")
parser.add_argument("--options", action="store_true", help="Generate audio for extra distractors.")
parser.add_argument("--word", action="append", help="Generate only the given term; repeat for multiple terms.")
parser.add_argument("--output-dir", type=Path, help="Write candidate clips to a separate folder.")
parser.add_argument("--kokoro-voices", type=Path, help="Use Kokoro's British bf_isabella voice pack with an ONNX model and adjacent config.json.")
args = parser.parse_args()
if args.kokoro_voices and args.accent != "en-GB":
    parser.error("--kokoro-voices requires en-GB")
if args.examples and args.options:
    parser.error("--examples and --options cannot be combined")
dist = Path(__file__).resolve().parent / "dist"
out = args.output_dir or dist / ("example-audio" if args.examples else "pronunciation") / args.accent
out.mkdir(parents=True, exist_ok=True)
deck = {}
for name in ("base-words", "paper-words", "paper-extra-reading", "paper-extra-mixed", "paper-writing-translation"):
    for item in json.loads((dist / (name + ".json")).read_text(encoding="utf-8-sig")):
        deck.setdefault(item["word"].strip().lower(), item)

if args.options:
    deck = dict.fromkeys(json.loads((dist / "option-pronunciations.json").read_text(encoding="utf-8")))

if args.word:
    missing = set(args.word) - deck.keys()
    if missing:
        parser.error("Unknown terms: " + ", ".join(sorted(missing)))
    deck = {word: deck[word] for word in args.word}

# Context disambiguates heteronyms and the initialism. Only the declared
# target pronunciation is synthesized (not the whole example sentence).
pronunciation = {"conduct": "kəndˈʌkt", "content": ("kˈɑːntɛnt" if args.accent == "en-US" else "kˈɒntɛnt"), "ai": "A I"}
direct = {"conduct", "content"}
# Cambridge UK IPA for words that need a fixed pronunciation in both isolated clips and sentences.
british_reviewed = {
    "tangible": ("tˈandʒɪbəl", "ˈtændʒəbəl"),
    "appalling": ("ɐpˈɔːlɪŋ", "əˈpɔːlɪŋ"),
}
british_word = args.accent == "en-GB" and not args.examples
if british_word:
    # Use explicit sounds for words that the British model has stretched or stressed incorrectly.
    british_overrides = {
        "achieve": "ətʃˈiːv",
        "effort": "ˈɛfət",
        "decade": "ˈdɛkeɪd",
        "demand": "dɪmˈɑːnd",
        "commend": "kəmˈend.",
        "hub": "ˈhʌb",
        "wealth": "ˈwɛlθ",
        "teach": "tˈiːtʃ",
    }
    british_overrides.update({word: reviewed for word, (_, reviewed) in british_reviewed.items()})
    pronunciation.update(british_overrides)
    direct.update(british_overrides)
# The Windows phonemizer cannot always open dictionaries from a Unicode path.
data = Path(piper.__file__).parent / "espeak-ng-data"
if not str(data).isascii():
    temporary = tempfile.TemporaryDirectory(prefix="cet6-voice-")
    data = Path(shutil.copytree(data, Path(temporary.name) / "espeak-ng-data"))

def create_kokoro_renderer(model, voices_path, data):
    import numpy as np
    import onnxruntime as ort
    from piper.phonemize_espeak import EspeakPhonemizer

    vocab = json.loads(model.with_name("config.json").read_text(encoding="utf-8"))["vocab"]
    with np.load(voices_path, allow_pickle=False) as voices:
        british_voice = voices["bf_isabella"]
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    session = ort.InferenceSession(str(model), sess_options=options, providers=["CPUExecutionProvider"])
    inputs = {info.name:info.type for info in session.get_inputs()}
    input_name = "tokens" if "tokens" in inputs else "input_ids"
    if inputs["speed"] != "tensor(float)":
        raise ValueError("Use a Kokoro export that accepts fractional synthesis speeds")
    phonemizer = EspeakPhonemizer(data)
    samplerate = 24000

    # Map eSpeak's IPA to the English symbols used by Kokoro's voice.
    symbols = {"eɪ":"A", "aɪ":"I", "əʊ":"Q", "aʊ":"W", "ɔɪ":"Y",
               "tʃ":"ʧ", "dʒ":"ʤ", "ɐ":"ə", "r":"ɹ", "ɫ":"l", "ɡ":"ɡ",
               "eə":"ɛː", "ɾ":"T", "ʔ":"t", "o":"ɔ", "\u0329":""}
    pattern = re.compile("|".join(map(re.escape,symbols)))
    reviewed_phones = {original: reviewed for original, reviewed in british_reviewed.values()}
    reviewed_pattern = re.compile(r"(?<!\w)(?:" + "|".join(map(re.escape, reviewed_phones)) + r")(?!\w)")

    def render(text, wav, *, phrase_ipa=None):
        sections = [phrase_ipa] if phrase_ipa else ["".join(p) for p in phonemizer.phonemize("en", text)]
        clips = []
        for section in sections:
            section = reviewed_pattern.sub(lambda match: reviewed_phones[match[0]], section)
            section = pattern.sub(lambda m:symbols[m[0]], section)
            tokens = [vocab[symbol] for symbol in section.strip() if symbol in vocab]
            if not 0 < len(tokens) <= len(british_voice):
                raise ValueError(f"Invalid phoneme count for {text!r}: {len(tokens)}")
            samples = session.run(None, {
                input_name:np.array([[0,*tokens,0]], dtype=np.int64),
                "style":british_voice[len(tokens)-1].astype(np.float32),
                "speed":np.array([0.86 if args.examples else 0.99], dtype=np.float32),
            })[0].ravel()
            if not np.isfinite(samples).all():
                raise ValueError(f"Non-finite waveform for {text!r}")
            audible = np.flatnonzero(np.abs(samples) >= 0.005)
            if not audible.size:
                raise ValueError(f"Silent clip for {text!r}")
            head = max(0, int(audible[0]) - int(0.05 * samplerate))
            tail = min(len(samples), int(audible[-1]) + int(0.09 * samplerate))
            clips.append(samples[head:tail])
        gap = np.zeros(int(0.17 * samplerate), dtype=np.float32)
        speech = np.concatenate([samples for clip in clips for samples in (clip,gap)])
        peak = float(np.max(np.abs(speech)))
        wav.setparams((1,2,samplerate,0,"NONE","not compressed"))
        wav.writeframes((speech * (0.8 * 32767 / peak)).astype("<i2").tobytes())

    return render

render_kokoro = create_kokoro_renderer(args.model, args.kokoro_voices, data) if args.kokoro_voices else None
voice = None if render_kokoro else PiperVoice.load(args.model, espeak_data_dir=data)
config = SynthesisConfig(
    length_scale=1.06 if british_word else 1.12,
    noise_scale=0.18 if british_word else 0.40,
    noise_w_scale=0.18 if british_word else 0.40,
    volume=0.8,
)
fixed_british_word_config = SynthesisConfig(
    length_scale=1.06,
    noise_scale=0,
    noise_w_scale=0,
    volume=0.8,
)
for n, term in enumerate(sorted(deck), 1):
    if not term.isascii() or any(not (c.isalpha() or c in " '-") for c in term):
        raise ValueError(f"Unexpected training term: {term}")
    text = pronunciation.get(term, term).replace("-", " ")
    if term in direct:
        text = f"[[ {text} ]]"
    if args.examples:
        text = deck[term]["example"].strip()
    # Sentence-final timing in this UK voice can draw out isolated words.
    if not british_word:
        text = text.rstrip(".!?") + "."
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        if render_kokoro:
            source = deck[term]["example"] if args.examples else term.replace("-", " ")
            if not args.examples and term == "ai":
                source = "A. I."
            ipa = pronunciation[term].rstrip(".") if not args.examples and term in direct else None
            render_kokoro(source, wav, phrase_ipa=ipa)
        else:
            word_config = fixed_british_word_config if british_word and term in british_overrides else config
            voice.synthesize_wav(text, wav, syn_config=word_config)
    buffer.seek(0)
    with wave.open(buffer, "rb") as wav:
        encoder = Encoder()
        encoder.set_channels(wav.getnchannels())
        encoder.set_in_sample_rate(wav.getframerate())
        encoder.set_bit_rate(64 if render_kokoro else 48)
        encoder.set_quality(2)
        frames = wav.getnframes()
        if frames < wav.getframerate() / 5:
            raise ValueError(f"Audio too short: {term}")
        silence = bytes(round(wav.getframerate() * 0.17) * wav.getsampwidth() * wav.getnchannels())
        payload = encoder.encode(silence + wav.readframes(frames)) + encoder.flush()
    filename = term.replace(" ", "_").replace("'", "_") + ".mp3"
    (out / filename).write_bytes(payload)
    if n % 50 == 0 or n == len(deck):
        print(f"Generated {n}/{len(deck)} audio clips", flush=True)
