// LiveKit Token Generation Service
// This can be integrated into your existing telegrip backend

const crypto = require('crypto');

class LiveKitTokenService {
  constructor(apiKey, apiSecret) {
    this.apiKey = apiKey || process.env.LIVEKIT_API_KEY;
    this.apiSecret = apiSecret || process.env.LIVEKIT_API_SECRET;

    if (!this.apiKey || !this.apiSecret) {
      throw new Error(
        'LiveKit API key and secret are required. Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET environment variables.',
      );
    }
  }

  /**
   * Generate a JWT token for LiveKit room access
   * @param {string} identity - Unique participant identifier
   * @param {string} room - Room name
   * @param {Object} grants - Permission grants
   * @param {number} ttl - Token time-to-live in seconds (default: 1 hour)
   * @returns {string} JWT token
   */
  generateToken(identity, room, grants = {}, ttl = 3600) {
    const now = Math.floor(Date.now() / 1000);

    // Default grants for video streaming
    const defaultGrants = {
      // Video grants
      video: {
        room: room,
        roomJoin: true,
        roomList: false,
        roomRecord: false,
        roomAdmin: false,
        roomCreate: false,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        canUpdateOwnMetadata: true,
        canPublishSources: ['camera', 'microphone', 'screen_share'],
      },
    };

    // Merge with provided grants
    const finalGrants = { ...defaultGrants, ...grants };

    // Create JWT header
    const header = {
      alg: 'HS256',
      typ: 'JWT',
    };

    // Create JWT payload
    const payload = {
      iss: this.apiKey,
      sub: identity,
      iat: now,
      exp: now + ttl,
      nbf: now,
      video: finalGrants.video,
    };

    // Encode header and payload
    const encodedHeader = this.base64UrlEncode(JSON.stringify(header));
    const encodedPayload = this.base64UrlEncode(JSON.stringify(payload));

    // Create signature
    const signatureInput = `${encodedHeader}.${encodedPayload}`;
    const signature = crypto
      .createHmac('sha256', this.apiSecret)
      .update(signatureInput)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');

    // Return complete JWT
    return `${encodedHeader}.${encodedPayload}.${signature}`;
  }

  /**
   * Generate token for publisher (can publish video/audio)
   */
  generatePublisherToken(identity, room, ttl = 3600) {
    return this.generateToken(
      identity,
      room,
      {
        video: {
          room: room,
          roomJoin: true,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
          canUpdateOwnMetadata: true,
          canPublishSources: ['camera', 'microphone', 'screen_share'],
        },
      },
      ttl,
    );
  }

  /**
   * Generate token for viewer (can only subscribe)
   */
  generateViewerToken(identity, room, ttl = 3600) {
    return this.generateToken(
      identity,
      room,
      {
        video: {
          room: room,
          roomJoin: true,
          canPublish: false,
          canSubscribe: true,
          canPublishData: false,
          canUpdateOwnMetadata: true,
          canPublishSources: [],
        },
      },
      ttl,
    );
  }

  /**
   * Generate token for admin (full permissions)
   */
  generateAdminToken(identity, room, ttl = 3600) {
    return this.generateToken(
      identity,
      room,
      {
        video: {
          room: room,
          roomJoin: true,
          roomList: true,
          roomRecord: true,
          roomAdmin: true,
          roomCreate: true,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
          canUpdateOwnMetadata: true,
          canPublishSources: ['camera', 'microphone', 'screen_share'],
        },
      },
      ttl,
    );
  }

  /**
   * Base64 URL encode
   */
  base64UrlEncode(str) {
    return Buffer.from(str)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');
  }

  /**
   * Validate token format (basic validation)
   */
  validateTokenFormat(token) {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return false;
    }

    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString());
      return payload.iss === this.apiKey;
    } catch (error) {
      return false;
    }
  }
}

// Express.js middleware for token generation
function createLiveKitTokenMiddleware(tokenService) {
  return (req, res, next) => {
    // Add token generation methods to request
    req.livekit = {
      generateToken: (identity, room, grants, ttl) =>
        tokenService.generateToken(identity, room, grants, ttl),
      generatePublisherToken: (identity, room, ttl) =>
        tokenService.generatePublisherToken(identity, room, ttl),
      generateViewerToken: (identity, room, ttl) =>
        tokenService.generateViewerToken(identity, room, ttl),
      generateAdminToken: (identity, room, ttl) =>
        tokenService.generateAdminToken(identity, room, ttl),
    };
    next();
  };
}

// REST API handlers for token generation
const tokenAPIHandlers = {
  // POST /api/livekit/token
  generateToken: (tokenService) => (req, res) => {
    try {
      const { identity, room, role = 'viewer', ttl } = req.body;

      if (!identity || !room) {
        return res.status(400).json({
          error: 'Missing required fields: identity, room',
        });
      }

      let token;
      switch (role) {
        case 'publisher':
          token = tokenService.generatePublisherToken(identity, room, ttl);
          break;
        case 'admin':
          token = tokenService.generateAdminToken(identity, room, ttl);
          break;
        case 'viewer':
        default:
          token = tokenService.generateViewerToken(identity, room, ttl);
          break;
      }

      res.json({
        token,
        identity,
        room,
        role,
        expiresIn: ttl || 3600,
      });
    } catch (error) {
      console.error('Token generation error:', error);
      res.status(500).json({
        error: 'Failed to generate token',
        message: error.message,
      });
    }
  },

  // GET /api/livekit/rooms
  listRooms: () => (req, res) => {
    // This would typically query your database for active rooms
    // For now, return a static list
    res.json({
      rooms: [
        { name: 'livestream', participants: 0 },
        { name: 'demo', participants: 0 },
      ],
    });
  },
};

// Usage example for integration with existing telegrip backend
function setupLiveKitAPI(app, apiKey, apiSecret) {
  const tokenService = new LiveKitTokenService(apiKey, apiSecret);

  // Add middleware
  app.use('/api/livekit', createLiveKitTokenMiddleware(tokenService));

  // Add routes
  app.post('/api/livekit/token', tokenAPIHandlers.generateToken(tokenService));
  app.get('/api/livekit/rooms', tokenAPIHandlers.listRooms());

  console.log('🎥 LiveKit API endpoints configured:');
  console.log('  POST /api/livekit/token - Generate access tokens');
  console.log('  GET /api/livekit/rooms - List available rooms');

  return tokenService;
}

module.exports = {
  LiveKitTokenService,
  createLiveKitTokenMiddleware,
  tokenAPIHandlers,
  setupLiveKitAPI,
};

// CLI usage example
if (require.main === module) {
  const apiKey = process.env.LIVEKIT_API_KEY || 'your-api-key';
  const apiSecret = process.env.LIVEKIT_API_SECRET || 'your-api-secret';

  const tokenService = new LiveKitTokenService(apiKey, apiSecret);

  // Generate example tokens
  console.log('🎥 LiveKit Token Examples:');
  console.log('');

  const publisherToken = tokenService.generatePublisherToken(
    'webcam-host',
    'livestream',
  );
  console.log('Publisher Token (webcam-host):');
  console.log(publisherToken);
  console.log('');

  const viewerToken = tokenService.generateViewerToken(
    'vr-viewer',
    'livestream',
  );
  console.log('Viewer Token (vr-viewer):');
  console.log(viewerToken);
  console.log('');

  const adminToken = tokenService.generateAdminToken('admin', 'livestream');
  console.log('Admin Token (admin):');
  console.log(adminToken);
}
