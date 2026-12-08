#!/usr/bin/env python3
"""Private, local Clark Operations website checkup. Python 3.10+, standard library only."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
from pathlib import Path
import re
import socket
import ssl
import sys
from urllib.parse import quote, urljoin, urlsplit, urlunsplit

LIMIT = 12
TIMEOUT = 5
MAX_HTML = 750_000
ORIGIN = 'http://127.0.0.1:8765'
CONTACT = re.compile(r'\b(contact|consultation|get in touch|talk to us|reach us|request a quote)\b', re.I)
UNSAFE_PATH = re.compile(r'/(?:wp-admin|wp-login\.php|wp-json|cart|checkout|my-account|logout|sign-out|unsubscribe|delete|remove)(?:/|$)', re.I)
TLS = ssl.create_default_context()


def normalize(value, add_scheme=False):
    value = value.strip()
    if not value or len(value) > 2048 or any(ord(c) < 32 for c in value) or '\\' in value:
        raise ValueError('Enter a valid public website URL.')
    if add_scheme and not re.match(r'^[a-z][a-z0-9+.-]*://', value, re.I):
        value = 'https://' + value
    try:
        p = urlsplit(value)
        if p.scheme not in ('http', 'https') or not p.hostname or p.username is not None or p.password is not None:
            raise ValueError
        port = 443 if p.scheme == 'https' else 80
        if p.port not in (None, port):
            raise ValueError
        host = p.hostname.rstrip('.').encode('idna').decode().lower()
        labels = host.split('.')
        if len(labels) < 2 or not all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', s) for s in labels):
            raise ValueError
        # This tool checks hosted sites, not raw IP addresses.
        if labels[-1].isdigit() or len(host) > 253:
            raise ValueError
        path = quote(p.path or '/', safe="/%:@!$&'()*+,;=-._~")
        # No queries: avoids tokens, tracking parameters, and query-triggered actions.
        if p.query or UNSAFE_PATH.search(path):
            raise ValueError
        return urlunsplit((p.scheme, host, path, '', ''))
    except (ValueError, UnicodeError):
        raise ValueError('Use a public HTTP(S) page URL without credentials, special ports, or query parameters.') from None


def site_host(url):
    return urlsplit(url).hostname.removeprefix('www.')


def public_addresses(host, port):
    resolved = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    addresses = list(dict.fromkeys(x[4][0] for x in resolved))
    if not addresses:
        raise ValueError('No public address found.')
    for addr in addresses:
        ip = ipaddress.ip_address(addr)
        if not ip.is_global or ip.is_multicast or ip.is_reserved or getattr(ip, 'ipv4_mapped', None):
            raise ValueError('Only public website addresses are allowed.')
    return sorted(addresses, key=lambda x: ':' in x)


class PinnedConnection(http.client.HTTPConnection):
    def __init__(self, host, port, addresses, secure):
        super().__init__(host, port, timeout=TIMEOUT)
        self.addresses, self.secure = addresses, secure

    def connect(self):
        last = None
        for addr in self.addresses[:2]:
            sock = None
            try:
                sock = socket.create_connection((addr, self.port), TIMEOUT)
                if self.secure:
                    sock = TLS.wrap_socket(sock, server_hostname=self.host)
                self.sock = sock
                return
            except OSError as exc:
                last = exc
                if sock is not None:
                    sock.close()
        raise last or OSError('Connection failed')


def fetch(url, body=False, allowed_host=None):
    original_host = allowed_host or site_host(url)
    for hop in range(4):
        p = urlsplit(url)
        port = 443 if p.scheme == 'https' else 80
        conn = PinnedConnection(p.hostname, port, public_addresses(p.hostname, port), p.scheme == 'https')
        try:
            conn.request('GET', p.path, headers={
                'User-Agent': 'ClarkOperations-WebsiteCheckup/1.0',
                'Accept': 'text/html,application/xhtml+xml,*/*;q=0.2',
                'Accept-Encoding': 'identity',
                'Connection': 'close',
            })
            response = conn.getresponse()
            status = response.status
            location = response.getheader('Location')
            if status in (301, 302, 303, 307, 308) and location:
                nxt = normalize(urljoin(url, location))
                if site_host(nxt) != original_host:
                    raise ValueError('Redirects to another domain; open the destination manually.')
                url = nxt
                continue
            content_type = (response.getheader('Content-Type') or '').lower()
            if body and 200 <= status < 300 and not ('text/html' in content_type or 'application/xhtml+xml' in content_type):
                raise ValueError('The URL did not return an HTML page.')
            html = ''
            if body and 200 <= status < 300:
                data = response.read(MAX_HTML + 1)
                if len(data) > MAX_HTML:
                    raise ValueError('This page is larger than the checkup can read.')
                charset = re.search(r'charset=["\']?([\w-]+)', content_type)
                try:
                    html = data.decode(charset.group(1) if charset else 'utf-8', errors='replace')
                except LookupError:
                    html = data.decode('utf-8', errors='replace')
            return status, url, html
        finally:
            conn.close()
    raise ValueError('Too many redirects; check the page manually.')


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.current = None
        self.regions = {'header': 0, 'nav': 0}
        self.title, self.in_title = '', False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in self.regions:
            self.regions[tag] += 1
        if tag == 'title':
            self.in_title = True
        if tag == 'a' and a.get('href') and 'download' not in a:
            self.current = {
                'href': a['href'], 'text': a.get('aria-label') or '',
                'top': any(self.regions.values()),
            }
        if tag == 'img' and self.current and a.get('alt'):
            self.current['text'] += ' ' + a['alt']

    def handle_endtag(self, tag):
        if tag in self.regions:
            self.regions[tag] = max(0, self.regions[tag] - 1)
        if tag == 'title':
            self.in_title = False
        if tag == 'a' and self.current:
            self.current['text'] = ' '.join(self.current['text'].split())[:160]
            self.links.append(self.current)
            self.current = None

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        if self.current:
            self.current['text'] += data


def probe(url, fetcher):
    try:
        status, _, _ = fetcher(url)
        state = 'Reached' if 200 <= status < 300 else 'Broken' if status in (404, 410) else 'Needs a manual check'
        return {'url': url, 'state': state, 'status': status}
    except (OSError, ValueError, http.client.HTTPException):
        return {'url': url, 'state': 'Needs a manual check', 'status': None}


def audit(value, fetcher=fetch):
    url = normalize(value, add_scheme=True)
    try:
        status, final_url, html = fetcher(url, body=True)
    except (OSError, http.client.HTTPException):
        raise ValueError('The page could not be reached. Try opening it in a browser first.') from None
    if not 200 <= status < 300:
        raise ValueError(f'The page responded with HTTP {status}. No link verdicts were made.')
    page = Page()
    page.feed(html)
    page.close()
    contacts, phones, emails, candidates = {}, set(), set(), {}
    for link in page.links:
        href = link['href'].strip()
        low = href.lower()
        if low.startswith('tel:') and len(href) > 4:
            phones.add(href)
            continue
        if low.startswith('mailto:') and len(href) > 7:
            emails.add(href.split('?', 1)[0])
            continue
        if not href or href.startswith('#'):
            continue
        try:
            target = normalize(urljoin(final_url, href))
        except ValueError:
            continue
        if site_host(target) != site_host(final_url) or target == final_url:
            continue
        path = urlsplit(target).path.lower()
        is_contact = bool(CONTACT.search(link['text']) or re.search(r'/contact(?:[-/]|$)', path))
        if is_contact:
            item = contacts.setdefault(target, {'url': target, 'labels': [], 'top': False})
            if link['text'] and link['text'] not in item['labels'] and len(item['labels']) < 4:
                item['labels'].append(link['text'])
            item['top'] = item['top'] or link['top']
        if not re.search(r'\.(?:pdf|jpg|jpeg|png|gif|svg|zip|mp4|webp|docx?)$', path):
            priority = 0 if is_contact else 1 if link['top'] else 2
            candidates[target] = min(candidates.get(target, 3), priority)

    samples = sorted(candidates, key=candidates.get)[:LIMIT]
    with ThreadPoolExecutor(max_workers=4) as pool:
        checks = list(pool.map(lambda u: probe(u, fetcher), samples))
    broken = [i for i in checks if i['state'] == 'Broken']
    unclear = [i for i in checks if i['state'] == 'Needs a manual check']
    contact_list = list(contacts.values())
    main_contact = next((i for i in contact_list if i['top']), contact_list[0] if contact_list else None)
    top = bool(main_contact and main_contact['top'])
    if main_contact:
        placement = 'in header/navigation markup' if top else 'outside header/navigation markup'
        label = main_contact['labels'][0] if main_contact['labels'] else 'Contact page link'
        contact_note = f'{label} found {placement}: {main_contact["url"]}.'
    else:
        contact_note = 'No on-site contact or consultation link detected in the page HTML.'
    note = [
        f'Website checkup: {final_url}',
        f'Contact path: {contact_note}',
        f'Clickable contact details: {len(phones)} phone link(s), {len(emails)} email link(s).',
        f'Links: {len(checks)} sampled of {len(candidates)} eligible; {len(broken)} returned 404/410; {len(unclear)} need a manual check.',
    ]
    note.extend(f'- HTTP {i["status"]}: {i["url"]}' for i in broken)
    if broken:
        next_step = 'Confirm the broken link in a browser before mentioning it.'
    elif not top:
        next_step = 'Check on a phone whether a first-time visitor can find a clear way to get in touch.'
    else:
        next_step = 'Check the contact path on a phone; confirm the form is usable without submitting anything.'
    note.append(f'Next step: {next_step}')
    return {
        'page': final_url, 'title': ' '.join(page.title.split())[:160], 'contacts': contact_list,
        'phone_count': len(phones), 'email_count': len(emails), 'eligible': len(candidates),
        'checks': checks, 'note': '\n'.join(note),
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, body, kind):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        return self.headers.get('Host') == '127.0.0.1:8765'

    def do_GET(self):
        if self.allowed() and self.path == '/':
            self.respond(200, Path(__file__).with_name('index.html').read_bytes(), 'text/html; charset=utf-8')
        else:
            self.respond(404, b'Not found', 'text/plain')

    def do_POST(self):
        status = 400
        try:
            if not self.allowed() or self.path != '/check' or self.headers.get('Origin') != ORIGIN:
                status = 403
                raise ValueError('Only the local checkup page can start a check.')
            if self.headers.get_content_type() != 'application/json':
                raise ValueError('Invalid request format.')
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 4096:
                raise ValueError('The request was empty or too long.')
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict) or not isinstance(data.get('url'), str):
                raise ValueError('Enter a website URL.')
            result, status = audit(data['url']), 200
        except (ValueError, UnicodeError) as exc:
            result = {'error': str(exc)}
        self.respond(status, json.dumps(result).encode(), 'application/json; charset=utf-8')


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('url', nargs='?', help='Check a URL directly and print the note instead of opening the local tool.')
    opts = args.parse_args()
    if opts.url:
        try:
            print(audit(opts.url)['note'])
        except ValueError as exc:
            sys.exit(str(exc))
    else:
        print(f'Open {ORIGIN} in your browser. Press Ctrl+C here to stop.', flush=True)
        try:
            with ThreadingHTTPServer(('127.0.0.1', 8765), Handler) as app:
                app.serve_forever()
        except KeyboardInterrupt:
            pass
