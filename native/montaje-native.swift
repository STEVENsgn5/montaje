// montaje-native: visión y voz locales con frameworks de Apple.
// Cada comando emite líneas JSON por stdout: {"progress":0.42} y un {"result":...} final.
import AVFoundation
import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import Speech
import Vision

func emit(_ object: Any) {
  guard let data = try? JSONSerialization.data(withJSONObject: object) else { return }
  FileHandle.standardOutput.write(data)
  FileHandle.standardOutput.write(Data([0x0A]))
}

func fail(_ message: String) -> Never {
  emit(["error": message])
  exit(1)
}

struct Arguments {
  var values: [String: String] = [:]
  var positional: [String] = []
  init(_ raw: [String]) {
    var index = 0
    while index < raw.count {
      if raw[index].hasPrefix("--"), index + 1 < raw.count {
        values[String(raw[index].dropFirst(2))] = raw[index + 1]
        index += 2
      } else {
        positional.append(raw[index])
        index += 1
      }
    }
  }
  func double(_ key: String, _ fallback: Double) -> Double { values[key].flatMap(Double.init) ?? fallback }
}

/// Recorre los cuadros de un video en orden, respetando la rotación de la pista.
func forEachFrame(
  path: String, start: Double, end: Double, fps: Double,
  body: (_ time: Double, _ index: Int, _ image: CIImage) throws -> Void
) async throws {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  guard let track = try await asset.loadTracks(withMediaType: .video).first else { fail("El archivo no tiene video") }
  let duration = try await asset.load(.duration).seconds
  let transform = try await track.load(.preferredTransform)
  let stop = end > 0 ? min(end, duration) : duration
  let reader = try AVAssetReader(asset: asset)
  reader.timeRange = CMTimeRange(
    start: CMTime(seconds: start, preferredTimescale: 600),
    end: CMTime(seconds: stop, preferredTimescale: 600))
  let output = AVAssetReaderTrackOutput(
    track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  output.alwaysCopiesSampleData = false
  reader.add(output)
  guard reader.startReading() else { fail(reader.error?.localizedDescription ?? "No se pudo leer el video") }

  // Vision trabaja en la orientación visible, igual que el compositor.
  let needsRotation = !transform.isIdentity
  var next = start
  var index = 0
  while let sample = output.copyNextSampleBuffer() {
    let time = CMSampleBufferGetPresentationTimeStamp(sample).seconds
    if time + 1e-4 < next { continue }
    guard let buffer = CMSampleBufferGetImageBuffer(sample) else { continue }
    var image = CIImage(cvPixelBuffer: buffer)
    if needsRotation {
      image = image.transformed(by: transform)
      image = image.transformed(by: CGAffineTransform(translationX: -image.extent.minX, y: -image.extent.minY))
    }
    try body(time, index, image)
    index += 1
    next = start + Double(index) / fps
    if index % 8 == 0 { emit(["progress": min(1, (time - start) / max(0.001, stop - start))]) }
  }
}

// MARK: - Segmentación

func segment(_ args: Arguments) async throws {
  guard let input = args.positional.first, let outDir = args.values["out"] else { fail("Uso: segment <video> --out <dir>") }
  let mode = args.values["mode"] ?? "person"
  let fps = args.double("fps", 15)
  let start = args.double("start", 0)
  let end = args.double("end", 0)
  let maxSide = args.double("maxSide", 720)
  try FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

  let context = CIContext(options: [.useSoftwareRenderer: false])
  let colorSpace = CGColorSpace(name: CGColorSpace.sRGB)!
  let handlerOptions: [VNImageOption: Any] = [:]
  var frames = 0
  var width = 0
  var height = 0
  var emptyFrames = 0

  try await forEachFrame(path: input, start: start, end: end, fps: fps) { _, index, image in
    let request: VNImageBasedRequest
    if mode == "subject" {
      request = VNGenerateForegroundInstanceMaskRequest()
    } else {
      let person = VNGeneratePersonSegmentationRequest()
      person.qualityLevel = .balanced
      person.outputPixelFormat = kCVPixelFormatType_OneComponent8
      request = person
    }
    let handler = VNImageRequestHandler(ciImage: image, options: handlerOptions)
    try handler.perform([request])

    var maskImage: CIImage?
    if let result = request.results?.first as? VNPixelBufferObservation {
      maskImage = CIImage(cvPixelBuffer: result.pixelBuffer)
    } else if let result = request.results?.first as? VNInstanceMaskObservation {
      let buffer = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler)
      maskImage = CIImage(cvPixelBuffer: buffer)
    }

    let scale = min(1, maxSide / max(image.extent.width, image.extent.height))
    let targetW = (image.extent.width * scale).rounded()
    let targetH = (image.extent.height * scale).rounded()
    var output: CIImage
    if let mask = maskImage {
      let scaled = mask.transformed(by: CGAffineTransform(scaleX: targetW / mask.extent.width, y: targetH / mask.extent.height))
      let alpha = CIFilter.maskToAlpha()
      alpha.inputImage = scaled
      output = alpha.outputImage ?? scaled
    } else {
      emptyFrames += 1
      output = CIImage(color: .clear).cropped(to: CGRect(x: 0, y: 0, width: targetW, height: targetH))
    }
    output = output.cropped(to: CGRect(x: 0, y: 0, width: targetW, height: targetH))
    let file = URL(fileURLWithPath: outDir).appendingPathComponent(String(format: "%06d.png", index))
    try context.writePNGRepresentation(of: output, to: file, format: .RGBA8, colorSpace: colorSpace)
    frames += 1
    width = Int(targetW)
    height = Int(targetH)
  }
  emit(["result": ["frames": frames, "fps": fps, "start": start, "width": width, "height": height, "emptyFrames": emptyFrames]])
}

// MARK: - Caras y saliencia

func faces(_ args: Arguments) async throws {
  guard let input = args.positional.first else { fail("Uso: faces <video>") }
  let fps = args.double("fps", 5)
  var samples: [[String: Any]] = []
  var size = CGSize.zero
  try await forEachFrame(path: input, start: args.double("start", 0), end: args.double("end", 0), fps: fps) { time, _, image in
    size = image.extent.size
    let handler = VNImageRequestHandler(ciImage: image, options: [:])
    let faceRequest = VNDetectFaceRectanglesRequest()
    try handler.perform([faceRequest])
    // Coordenadas normalizadas con origen arriba a la izquierda, como el compositor.
    var boxes = (faceRequest.results ?? []).map { face -> [String: Double] in
      let box = face.boundingBox
      return ["x": box.midX, "y": 1 - box.midY, "w": box.width, "h": box.height, "c": Double(face.confidence)]
    }
    var source = "face"
    if boxes.isEmpty {
      let saliency = VNGenerateAttentionBasedSaliencyImageRequest()
      try handler.perform([saliency])
      if let object = (saliency.results?.first)?.salientObjects?.first {
        let box = object.boundingBox
        boxes = [["x": box.midX, "y": 1 - box.midY, "w": box.width, "h": box.height, "c": Double(object.confidence)]]
        source = "saliency"
      }
    }
    samples.append(["t": time, "boxes": boxes, "source": source])
  }
  emit(["result": ["width": size.width, "height": size.height, "samples": samples]])
}

// MARK: - Transcripción

func transcribe(_ args: Arguments) async throws {
  guard let input = args.positional.first else { fail("Uso: transcribe <audio>") }
  let requested = Locale(identifier: args.values["locale"] ?? "es-CO")
  var locale = await SpeechTranscriber.supportedLocale(equivalentTo: requested)
  if locale == nil {
    let language = requested.language.languageCode?.identifier
    locale = await SpeechTranscriber.supportedLocales.first { $0.language.languageCode?.identifier == language }
  }
  guard let locale else { fail("Idioma no disponible para transcripción local: \(requested.identifier)") }

  let transcriber = SpeechTranscriber(
    locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
  if let install = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
    emit(["status": "Descargando modelo de voz de Apple"])
    try await install.downloadAndInstall()
  }
  let analyzer = SpeechAnalyzer(modules: [transcriber])
  let file = try AVAudioFile(forReading: URL(fileURLWithPath: input))
  let totalSeconds = Double(file.length) / file.processingFormat.sampleRate

  let collector = Task { () -> [[String: Any]] in
    var words: [[String: Any]] = []
    for try await result in transcriber.results where result.isFinal {
      for run in result.text.runs {
        let text = String(result.text[run.range].characters).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, let range = run.audioTimeRange else { continue }
        words.append(["w": text, "s": range.start.seconds, "e": range.end.seconds])
        emit(["progress": min(1, range.end.seconds / max(0.001, totalSeconds))])
      }
    }
    return words
  }
  if let last = try await analyzer.analyzeSequence(from: file) {
    try await analyzer.finalizeAndFinish(through: last)
  } else {
    await analyzer.cancelAndFinishNow()
  }
  let words = try await collector.value
  emit(["result": ["locale": locale.identifier, "words": words]])
}

@main
struct Main {
  static func main() async {
    let raw = Array(CommandLine.arguments.dropFirst())
    guard let command = raw.first else { fail("Comandos: segment, faces, transcribe") }
    let args = Arguments(Array(raw.dropFirst()))
    do {
      switch command {
      case "segment": try await segment(args)
      case "faces": try await faces(args)
      case "transcribe": try await transcribe(args)
      default: fail("Comando desconocido: \(command)")
      }
    } catch {
      fail(error.localizedDescription)
    }
  }
}
