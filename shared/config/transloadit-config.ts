// review status:unreviewed

// biome-ignore-all lint/suspicious/noTemplateCurlyInString: ${VAR} placeholders are Transloadit assembly variables
const thumbnail = {
  publicBucket: true,
  steps: {
    converted: { use: ':original', robot: '/image/resize', background: 'none', format: 'webp' },
    thumbnail: {
      use: 'converted',
      robot: '/image/resize',
      background: 'none',
      resize_strategy: 'fit',
      width: 200,
      height: 200,
    },
  },
  use: ['thumbnail'] as const,
};

const banner = {
  publicBucket: true,
  steps: {
    converted: { use: ':original', robot: '/image/resize', background: 'none', format: 'webp' },
    banner: {
      use: 'converted',
      robot: '/image/resize',
      background: 'none',
      resize_strategy: 'fit',
      width: 2000,
      height: 700,
    },
  },
  use: ['banner'] as const,
};

// @link https://transloadit.com/docs/transcoding/file-filtering/file-filter/
const attachment = {
  publicBucket: false,
  steps: {
    filter_images: {
      use: ':original',
      robot: '/file/filter',
      accepts: [['${file.mime}', 'regex', '^image/']],
    },
    filter_documents: {
      use: ':original',
      robot: '/file/filter',
      accepts: [
        ['${file.mime}', 'regex', '^application/(msword|vnd\\.openxmlformats-officedocument.*)$'],
        ['${file.mime}', 'regex', '^text/'],
      ],
      declines: [
        ['${file.mime}', 'regex', '^application/pdf$'],
        ['${file.mime}', 'regex', '^application/zip$'],
      ],
    },
    filter_audio: {
      use: ':original',
      robot: '/file/filter',
      accepts: [['${file.mime}', 'regex', '^audio/']],
    },
    filter_pdf: {
      use: ':original',
      robot: '/file/filter',
      accepts: [['${file.mime}', 'regex', '^application/pdf$']],
    },
    converted_image: {
      use: 'filter_images',
      robot: '/image/resize',
      background: 'none',
      resize_strategy: 'fit',
      width: 1800,
      height: 1800,
      format: 'webp',
    },
    converted_audio: { use: 'filter_audio', robot: '/audio/encode', preset: 'mp3' },
    converted_document: {
      use: 'filter_documents',
      robot: '/document/convert',
      format: 'pdf',
      accepted: ['doc', 'docx', 'html', 'latex', 'md', 'odt', 'ppt', 'pptx', 'rtf', 'txt', 'xhtml', 'xls', 'xlsx'],
    },
    thumb_pdf: {
      use: 'filter_pdf',
      robot: '/document/thumbs',
      count: 1,
      page: 1,
      format: 'png',
      width: 640,
      height: 800,
    },
    thumb_document: {
      use: 'converted_document',
      robot: '/document/thumbs',
      count: 1,
      page: 1,
      format: 'png',
      width: 640,
      height: 800,
    },
    thumb_video: {
      use: ':original',
      robot: '/video/thumbs',
      count: 1,
      format: 'png',
      width: 640,
      height: 360,
    },
    thumb_image: {
      use: 'filter_images',
      robot: '/image/resize',
      background: 'none',
      resize_strategy: 'fit',
      format: 'webp',
      width: 900,
      height: 900,
    },
    thumb_image_tiny: {
      use: 'filter_images',
      robot: '/image/resize',
      background: 'none',
      resize_strategy: 'fit',
      format: 'webp',
      width: 100,
      height: 100,
    },
  },
  use: [
    ':original',
    'thumb_image',
    'thumb_image_tiny',
    'thumb_video',
    'thumb_pdf',
    'thumb_document',
    'converted_image',
    'converted_audio',
    'converted_document',
  ] as const,
};

/**
 * Newsletter images: email clients load them from the public bucket. JPEG for email clients, never enlarged, and only a
 * system admin gets a token for them.
 */
const newsletter = {
  publicBucket: true,
  systemAdminOnly: true,
  steps: {
    image: { use: ':original', robot: '/image/resize', resize_strategy: 'fit', width: 1200, height: 1200, zoom: false, format: 'jpg' },
  },
  use: ['image'] as const,
};

/** Transloadit's EU host: an assembly made through it is processed in eu-west-1 (Ireland), where the global host picks the nearest region. */
export const transloaditService = 'https://api2-eu-west-1.transloadit.com';

/**
 * Transloadit pipelines per upload template. `publicBucket` decides where the API lets a template store: `true`
 * writes public-read objects to the public bucket, for what the app shows publicly by design (avatars, logos,
 * banners, newsletter images); anything else stays private. A public template exports only images it re-encoded,
 * never `:original`. `systemAdminOnly` templates store under the system prefix, outside every organization.
 */
export const uploadTemplates = { thumbnail, banner, attachment, newsletter };
