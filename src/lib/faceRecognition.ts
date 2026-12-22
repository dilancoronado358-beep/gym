type FaceApiModule = typeof import('@vladmandic/face-api')

let faceapiPromise: Promise<FaceApiModule> | null = null
let modelsLoaded = false

async function getFaceApi(): Promise<FaceApiModule> {
  if (!faceapiPromise) {
    faceapiPromise = import('@vladmandic/face-api')
  }
  return faceapiPromise
}

export async function ensureFaceModelsLoaded(): Promise<void> {
  if (modelsLoaded) return
  const faceapi = await getFaceApi()
  const modelPath = '/models'

  await Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri(modelPath),
    faceapi.nets.faceLandmark68TinyNet.loadFromUri(modelPath),
    faceapi.nets.faceRecognitionNet.loadFromUri(modelPath),
  ])
  modelsLoaded = true
}

/**
 * Extrae el descriptor matemático 128D real de un rostro visible en el elemento <video>.
 * Nunca guarda imágenes en texto plano; únicamente devuelve el vector numérico de 128 dimensiones.
 */
export async function extractFaceDescriptorFromVideo(
  videoEl: HTMLVideoElement,
): Promise<number[] | null> {
  await ensureFaceModelsLoaded()
  const faceapi = await getFaceApi()

  const detection = await faceapi
    .detectSingleFace(
      videoEl,
      new faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.45 }),
    )
    .withFaceLandmarks(true)
    .withFaceDescriptor()

  if (!detection?.descriptor) return null
  return Array.from(detection.descriptor)
}

/**
 * Promedia múltiples capturas del mismo rostro para obtener un vector 128D más preciso
 * durante el enrolamiento facial en la tablet.
 */
export function averageDescriptors(descriptors: number[][]): number[] {
  if (descriptors.length === 0) return []
  const length = descriptors[0].length
  const avg = new Array<number>(length).fill(0)
  for (const desc of descriptors) {
    for (let i = 0; i < length; i++) {
      avg[i] += desc[i]
    }
  }
  return avg.map((v) => v / descriptors.length)
}
