variable "image" {
  type = string
}

job "xiangji" {
  datacenters = ["dc1"]
  type = "service"

  group "xiangji" {
    count = 1
    network {
      mode = "host"
      port "http" {}
    }
    update {
      max_parallel = 1
      min_healthy_time = "10s"
      healthy_deadline = "2m"
      auto_revert = true
    }
    task "migrate" {
      lifecycle {
        hook = "prestart"
        sidecar = false
      }
      driver = "docker"
      config {
        image = var.image
        network_mode = "host"
        force_pull = false
        readonly_rootfs = true
        cap_drop = ["ALL"]
        command = "node"
        args = ["dist/scripts/migrate.js"]
      }
      template {
        destination = "secrets/migrate.env"
        perms = "0600"
        env = true
        error_on_missing_key = true
        data = <<-ENV
          {{ with nomadVar "nomad/jobs/xiangji" }}
          DATABASE_URL={{ .DATABASE_URL | toJSON }}
          {{ end }}
        ENV
      }
      resources {
        cpu = 200
        memory = 256
      }
    }
    task "web" {
      driver = "docker"
      config {
        image = var.image
        network_mode = "host"
        force_pull = false
        readonly_rootfs = true
        cap_drop = ["ALL"]
      }
      env {
        PORT = "${NOMAD_PORT_http}"
        HOST = "${NOMAD_IP_http}"
        OSS_REGION = "oss-cn-hangzhou"
        OSS_ENDPOINT = "oss-cn-hangzhou.aliyuncs.com"
        OSS_PREFIX = "xiangji/v3"
        PUBLIC_SITE_URL = "https://xiangji.xjdao.xyz"
        XJDAO_REDIRECT_URI = "https://xiangji.xjdao.xyz/auth/xjdao/callback"
        XJDAO_FRONTEND_ORIGIN = "https://xjdao.xyz"
        XJDAO_API_ORIGIN = "https://xjdao.xyz"
      }
      template {
        destination = "secrets/xiangji.env"
        perms = "0600"
        env = true
        error_on_missing_key = true
        data = <<-ENV
          {{ with nomadVar "nomad/jobs/xiangji" }}
          DATABASE_URL={{ .DATABASE_URL | toJSON }}
          {{ end }}
          {{ with nomadVar "nomad/jobs/xiangji/xiangji/web" }}
          OSS_PUBLIC_BASE_URL={{ .OSS_PUBLIC_BASE_URL | toJSON }}
          OSS_BUCKET={{ .OSS_BUCKET | toJSON }}
          OSS_ACCESS_KEY_ID={{ .OSS_ACCESS_KEY_ID | toJSON }}
          OSS_ACCESS_KEY_SECRET={{ .OSS_ACCESS_KEY_SECRET | toJSON }}
          OSS_STS_TOKEN={{ .OSS_STS_TOKEN | toJSON }}
          COOKIE_SECRET={{ .COOKIE_SECRET | toJSON }}
          XJDAO_CLIENT_ID={{ .XJDAO_CLIENT_ID | toJSON }}
          XJDAO_CLIENT_SECRET={{ .XJDAO_CLIENT_SECRET | toJSON }}
          AMAP_WEB_KEY={{ .AMAP_WEB_KEY | toJSON }}
          {{ end }}
        ENV
      }
      resources {
        cpu = 300
        memory = 384
      }
      service {
        name = "xiangji"
        provider = "nomad"
        port = "http"
        tags = [
          "traefik.enable=true",
          "traefik.http.routers.xiangji.rule=Host(`xiangji.xjdao.xyz`)",
          "traefik.http.routers.xiangji.tls=true",
          "traefik.http.routers.xiangji.tls.certresolver=le-http",
        ]
        check {
          type = "http"
          path = "/api/health"
          interval = "10s"
          timeout = "3s"
        }
      }
    }
  }
}
