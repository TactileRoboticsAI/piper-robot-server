#!/bin/bash

# LiveKit VR Streaming Setup Script
# Automates deployment of low-latency VR video streaming system

set -e

echo "🎥 LiveKit VR Streaming Setup"
echo "==============================="

# Check prerequisites
check_prerequisites() {
    echo "📋 Checking prerequisites..."
    
    if ! command -v docker &> /dev/null; then
        echo "❌ Docker is not installed. Please install Docker first."
        exit 1
    fi
    
    if ! command -v docker-compose &> /dev/null; then
        echo "❌ Docker Compose is not installed. Please install Docker Compose first."
        exit 1
    fi
    
    if ! command -v node &> /dev/null; then
        echo "⚠️  Node.js not found. Some features may not work."
    fi
    
    echo "✅ Prerequisites check passed"
}

# Generate API keys
generate_keys() {
    echo "🔑 Generating API keys..."
    
    API_KEY=$(openssl rand -base64 32 | tr -d '\n')
    API_SECRET=$(openssl rand -base64 32 | tr -d '\n')
    
    echo "Generated API Key: $API_KEY"
    echo "Generated API Secret: $API_SECRET"
}

# Create environment file
create_env_file() {
    echo "📝 Creating environment file..."
    
    if [ -f .env ]; then
        echo "⚠️  .env file already exists. Backing up to .env.backup"
        cp .env .env.backup
    fi
    
    cat > .env << EOF
# LiveKit VR Streaming Environment Configuration
LIVEKIT_API_KEY=$API_KEY
LIVEKIT_API_SECRET=$API_SECRET
DOMAIN=${DOMAIN:-localhost}
GRAFANA_PASSWORD=${GRAFANA_PASSWORD:-admin}
EOF
    
    echo "✅ Environment file created"
}

# Create certificates directory
setup_certificates() {
    echo "🔒 Setting up certificates..."
    
    mkdir -p certs
    
    if [ ! -f certs/cert.pem ] || [ ! -f certs/key.pem ]; then
        echo "📜 Generating self-signed certificate for development..."
        openssl req -x509 -newkey rsa:4096 -keyout certs/key.pem -out certs/cert.pem -days 365 -nodes \
            -subj "/C=US/ST=State/L=City/O=Organization/CN=${DOMAIN:-localhost}"
        echo "✅ Self-signed certificate generated"
    else
        echo "✅ Certificates already exist"
    fi
}

# Setup monitoring directories
setup_monitoring() {
    echo "📊 Setting up monitoring..."
    
    mkdir -p grafana/dashboards grafana/datasources
    
    # Create Prometheus datasource
    cat > grafana/datasources/prometheus.yml << EOF
apiVersion: 1
datasources:
  - name: Prometheus
    type: prometheus
    access: proxy
    url: http://prometheus:9090
    isDefault: true
EOF

    # Create basic Prometheus config
    cat > prometheus.yml << EOF
global:
  scrape_interval: 15s
  evaluation_interval: 15s

scrape_configs:
  - job_name: 'livekit'
    static_configs:
      - targets: ['livekit:6789']
    scrape_interval: 5s
    metrics_path: /metrics
EOF
    
    echo "✅ Monitoring configuration created"
}

# Start services
start_services() {
    echo "🚀 Starting LiveKit services..."
    
    docker-compose up -d
    
    echo "⏳ Waiting for services to start..."
    sleep 10
    
    # Check service health
    if docker-compose ps | grep -q "Up"; then
        echo "✅ Services started successfully"
        
        echo ""
        echo "🌐 Service URLs:"
        echo "  LiveKit Server: http://localhost:7880"
        echo "  Prometheus: http://localhost:9090"
        echo "  Grafana: http://localhost:3000 (admin/admin)"
        echo ""
        echo "📱 Client URLs:"
        echo "  VR Viewer: http://localhost/livestream_viewer.html"
        echo "  Webcam Publisher: http://localhost/webcam_publisher.html"
        
    else
        echo "❌ Some services failed to start. Check logs with: docker-compose logs"
        exit 1
    fi
}

# Test token generation
test_token_generation() {
    echo "🧪 Testing token generation..."
    
    if command -v node &> /dev/null; then
        # Create test script
        cat > test_token.js << EOF
const { LiveKitTokenService } = require('./token_service.js');

const tokenService = new LiveKitTokenService('$API_KEY', '$API_SECRET');

console.log('Publisher Token:');
console.log(tokenService.generatePublisherToken('test-publisher', 'test-room'));

console.log('\nViewer Token:');
console.log(tokenService.generateViewerToken('test-viewer', 'test-room'));
EOF
        
        if node test_token.js; then
            echo "✅ Token generation test passed"
        else
            echo "⚠️  Token generation test failed"
        fi
        
        rm test_token.js
    else
        echo "⚠️  Skipping token test (Node.js not available)"
    fi
}

# Display final instructions
show_instructions() {
    echo ""
    echo "🎉 Setup Complete!"
    echo "=================="
    echo ""
    echo "Next steps:"
    echo "1. Open VR headset browser and go to: http://$(hostname -I | cut -d' ' -f1)/livestream_viewer.html"
    echo "2. Open desktop browser and go to: http://$(hostname -I | cut -d' ' -f1)/webcam_publisher.html"
    echo "3. Start camera on publisher page"
    echo "4. Connect both clients to the 'livestream' room"
    echo "5. Enter VR mode to see the video stream with controller tracking"
    echo ""
    echo "Configuration:"
    echo "  API Key: $API_KEY"
    echo "  Room Name: livestream"
    echo "  Server URL: ws://$(hostname -I | cut -d' ' -f1):7880"
    echo ""
    echo "Troubleshooting:"
    echo "  View logs: docker-compose logs -f livekit"
    echo "  Check status: docker-compose ps"
    echo "  Stop services: docker-compose down"
    echo ""
}

# Main execution
main() {
    # Parse command line arguments
    while [[ $# -gt 0 ]]; do
        case $1 in
            --domain)
                DOMAIN="$2"
                shift 2
                ;;
            --grafana-password)
                GRAFANA_PASSWORD="$2"
                shift 2
                ;;
            --skip-certs)
                SKIP_CERTS=true
                shift
                ;;
            --help)
                echo "Usage: $0 [options]"
                echo "Options:"
                echo "  --domain DOMAIN           Set domain name (default: localhost)"
                echo "  --grafana-password PASS   Set Grafana admin password (default: admin)"
                echo "  --skip-certs             Skip certificate generation"
                echo "  --help                   Show this help"
                exit 0
                ;;
            *)
                echo "Unknown option: $1"
                exit 1
                ;;
        esac
    done
    
    check_prerequisites
    generate_keys
    create_env_file
    
    if [ "$SKIP_CERTS" != "true" ]; then
        setup_certificates
    fi
    
    setup_monitoring
    start_services
    test_token_generation
    show_instructions
}

# Run main function
main "$@" 