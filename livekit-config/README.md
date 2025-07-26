# VR Livestream System - LiveKit Deployment

A low-latency VR video streaming solution using LiveKit WebRTC infrastructure with A-Frame VR display and controller visualization.

## 🎯 System Overview

- **Glass-to-glass latency**: ≤ 200ms target
- **Codec**: H.264 Baseline (Quest hardware decode)
- **Resolution**: Up to 1280x720 @ 30fps with simulcast
- **Platform**: Meta Quest 2/3 via Chromium browser
- **Infrastructure**: LiveKit SFU with Redis clustering

## 🚀 Quick Start

### 1. Prerequisites

```bash
# Install Docker and Docker Compose
sudo apt update
sudo apt install docker.io docker-compose

# Clone the telegrip repository
git clone <your-repo>
cd telegrip/livekit-config
```

### 2. Environment Setup

```bash
# Create environment file
cp .env.example .env

# Edit environment variables
nano .env
```

Required environment variables:

```bash
# LiveKit API credentials
LIVEKIT_API_KEY=your-api-key-here
LIVEKIT_API_SECRET=your-secret-here

# Domain for HTTPS/TURN-TLS
DOMAIN=your-domain.com

# Optional: Grafana admin password
GRAFANA_PASSWORD=secure-password
```

### 3. Generate API Keys

```bash
# Generate secure API credentials
node -e "console.log('API_KEY:', require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log('API_SECRET:', require('crypto').randomBytes(32).toString('base64'))"
```

### 4. Start Services

```bash
# Start all services
docker-compose up -d

# Check status
docker-compose ps

# View logs
docker-compose logs -f livekit
```

### 5. Verify Installation

- **LiveKit Server**: http://localhost:7880
- **Prometheus Metrics**: http://localhost:9090
- **Grafana Dashboard**: http://localhost:3000 (admin/admin)

## 📱 Client Setup

### VR Viewer (Quest Browser)

1. Open Quest browser and navigate to: `https://your-domain/livestream_viewer.html`
2. Enter connection details:
   - **Server URL**: `wss://your-domain:7880`
   - **Room Name**: `livestream`
   - **Participant Name**: `vr-viewer`
3. Click "Connect to Room"
4. Click "Enter VR" to start VR mode

### Webcam Publisher

1. Open desktop browser: `https://your-domain/webcam_publisher.html`
2. Configure camera settings (720p @ 30fps recommended)
3. Click "Start Camera"
4. Click "Connect & Publish"

## 🔧 Configuration

### LiveKit Server Tuning

Edit `livekit.yaml` for performance optimization:

```yaml
# Low-latency settings
rtc:
  dynacast: true
  congestion_control:
    enabled: true
    cc_algorithm: 'gcc'
  packet_loss_threshold: 0.05

# Video optimization for VR
video:
  hardware_encoder: true
  codecs:
    - mime: 'video/H264'
      fmtp: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f'
```

### Simulcast Layers

Adaptive quality based on network conditions:

- **Low**: 320x240 @ 15fps (150kbps)
- **Medium**: 640x480 @ 30fps (500kbps)
- **High**: 1280x720 @ 30fps (1.5Mbps)

### TURN Configuration

For NAT traversal in restrictive networks:

```yaml
rtc:
  turn:
    enabled: true
    domain: 'your-domain.com'
    tls_port: 443
    udp_port: 3478
```

## 📊 Monitoring & Analytics

### Performance Metrics

Access Prometheus metrics at `:6789/metrics`:

- **RTT**: Round-trip time
- **Jitter**: Network variability
- **Packet Loss**: Connection quality
- **Bitrate**: Bandwidth utilization
- **Frame Rate**: Video performance

### Grafana Dashboards

Pre-configured dashboards for:

- Real-time connection status
- Bandwidth utilization
- Latency histograms
- Error rates and alerts

### WebRTC Internals

Debug connection issues:

1. Open `chrome://webrtc-internals` in browser
2. Monitor connection stats during streaming
3. Check codec negotiation and bandwidth

## 🛠️ Troubleshooting

### Common Issues

#### High Latency (>200ms)

1. **Check network conditions**:

   ```bash
   # Test RTT to server
   ping your-domain.com

   # Check bandwidth
   speedtest-cli
   ```

2. **Verify codec selection**:

   - Ensure H.264 hardware decode is active
   - Check WebRTC internals for codec info

3. **Optimize server settings**:

   ```yaml
   # Reduce buffer sizes
   rtc:
     packet_loss_threshold: 0.02

   # Enable congestion control
   congestion_control:
     enabled: true
   ```

#### Connection Failures

1. **TURN server issues**:

   ```bash
   # Test TURN connectivity
   docker-compose logs livekit | grep -i turn
   ```

2. **Firewall configuration**:

   ```bash
   # Required ports
   7880/tcp    # WebSocket
   7881/tcp    # WebRTC/TCP fallback
   3478/udp    # TURN UDP
   443/tcp     # HTTPS/TURN-TLS
   50000-60000/udp  # RTP media range
   ```

3. **Certificate issues**:
   ```bash
   # Check TLS certificate
   openssl s_client -connect your-domain.com:443
   ```

#### Video Quality Issues

1. **Bandwidth optimization**:

   ```javascript
   // Client-side quality control
   room.localParticipant.setVideoQuality('medium');
   ```

2. **Hardware acceleration**:

   - Verify Quest hardware decode capability
   - Check for browser compatibility

3. **Network diagnostics**:

   ```bash
   # Monitor network usage
   iftop -i eth0

   # Check packet loss
   mtr your-domain.com
   ```

### Debug Commands

```bash
# Container logs
docker-compose logs -f livekit
docker-compose logs -f redis

# Resource usage
docker stats

# Network connectivity
docker-compose exec livekit ping redis
docker-compose exec livekit netstat -tulpn

# LiveKit API test
curl -X POST http://localhost:7880/api/livekit/token \
  -H "Content-Type: application/json" \
  -d '{"identity":"test","room":"debug"}'
```

## 🔒 Security

### Production Deployment

1. **Use strong API credentials**:

   ```bash
   # Generate 256-bit keys
   openssl rand -base64 32
   ```

2. **Enable HTTPS/TLS**:

   ```yaml
   # Caddy auto-HTTPS
   caddy:
     environment:
       - DOMAIN=your-secure-domain.com
   ```

3. **Restrict CORS origins**:

   ```yaml
   development:
     enable_cors: false # Disable in production
   ```

4. **Configure firewall**:
   ```bash
   # UFW example
   ufw allow 80/tcp
   ufw allow 443/tcp
   ufw allow 7880/tcp
   ufw allow 3478/udp
   ufw allow 50000:60000/udp
   ```

### Token Security

- Tokens expire after 1 hour by default
- Use role-based permissions (publisher/viewer/admin)
- Implement server-side token validation

## 📈 Scaling

### Horizontal Scaling

```yaml
# Multi-node deployment
services:
  livekit-node1:
    image: livekit/livekit-server
    environment:
      - NODE_ID=node1

  livekit-node2:
    image: livekit/livekit-server
    environment:
      - NODE_ID=node2
```

### Load Balancing

```yaml
# Nginx upstream
upstream livekit {
server livekit-node1:7880;
server livekit-node2:7880;
}
```

### Resource Limits

```yaml
# Docker resource constraints
services:
  livekit:
    deploy:
      resources:
        limits:
          cpus: '2.0'
          memory: 4G
        reservations:
          cpus: '1.0'
          memory: 2G
```

## 🎮 VR Integration

### Controller Coordinate Systems

The VR viewer displays real-time coordinate systems for both controllers:

- **Red axis**: X (right)
- **Green axis**: Y (up)
- **Blue axis**: Z (forward)

### Interaction Features

- **Grip buttons**: Reposition video plane
- **Real-time tracking**: Position and rotation display
- **Performance overlay**: Latency and bitrate stats

### Browser Compatibility

Tested on:

- Meta Quest 2 (Browser v33+)
- Meta Quest 3 (Browser v35+)
- Chrome Desktop (WebXR support)

## 📞 Support

### Community Resources

- [LiveKit Documentation](https://docs.livekit.io)
- [A-Frame VR Documentation](https://aframe.io)
- [WebRTC Troubleshooting](https://webrtc.org)

### Issue Reporting

Include in bug reports:

- Browser/device versions
- Network configuration
- WebRTC internal stats
- Server logs with timestamps

---

**Built with ❤️ for low-latency VR streaming**
