location = /cloud/lan-check {
    default_type "text/plain; charset=utf-8";
    add_header Cache-Control "no-store" always;
    return 200 "Air Cloud · 公网中转\n";
}

location = /cloud {
    return 308 /cloud/$is_args$args;
}

location ^~ /cloud/ {
    error_page 418 = @air_cloud_page;
    if ($air_page_read) { return 418; }
    proxy_pass http://$air_target;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    add_header X-AirCloud-Parallel $air_ranges;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_redirect off;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_connect_timeout 2s;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;

    # Do not replay credentials or chunk writes. Browser checks the NAS offset.
    location ~ ^/cloud/web/(client/login|admin/login|client/pubshares/[^/]+/login|client/file/chunks)$ {
        error_page 418 = @air_cloud_page;
        if ($air_page_read) { return 418; }
        proxy_pass http://$air_target;
        proxy_read_timeout 35s;
        proxy_send_timeout 35s;
        proxy_next_upstream error timeout;
        proxy_next_upstream_tries 2;
    }

    location ^~ /cloud/static/ {
        proxy_pass http://air_cloud_mini;
        proxy_connect_timeout 2s;
        proxy_read_timeout 9s;
        proxy_send_timeout 9s;
        proxy_next_upstream error timeout invalid_header http_502 http_504;
        proxy_next_upstream_tries 2;
        proxy_next_upstream_timeout 12s;
        gzip on;
        gzip_vary on;
        gzip_min_length 1024;
        gzip_types text/css text/javascript application/javascript image/svg+xml;
    }
}

location @air_cloud_page {
    proxy_pass http://air_cloud_mini;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_redirect off;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_connect_timeout 2s;
    proxy_read_timeout 9s;
    proxy_send_timeout 9s;
    proxy_next_upstream error timeout invalid_header http_502 http_504;
    proxy_next_upstream_tries 2;
    proxy_next_upstream_timeout 12s;
}
