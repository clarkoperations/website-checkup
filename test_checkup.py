import socket
import unittest
from unittest.mock import patch

from checkup import audit, normalize, public_addresses


class CheckupTests(unittest.TestCase):
    def test_audit_distinguishes_broken_links_from_blocked_links(self):
        root = 'https://example.com/'
        calls = []
        html = '''<title>Sample</title><header><nav><a href="/contact">Contact</a>
        <a href="/old">Old</a></nav></header><a href="/blocked">Blocked</a>
        <a href="https://outside.example/">External</a><a href="/old#top">Duplicate</a>
        <a href="/checkout/">Checkout</a><a href="/action/?token=123">Skip</a>
        <a href="tel:+12065550123">Phone</a><a href="mailto:info@example.com">Email</a>'''
        def fake(url, body=False):
            calls.append(url)
            return (200, root, html) if body else (
                {'contact': 200, 'old': 404, 'blocked': 403}[url.rsplit('/', 1)[-1]], url, '')
        report = audit('example.com', fake)
        self.assertEqual(set(calls), {root, root+'contact', root+'old', root+'blocked'})
        self.assertEqual(report['checks'][0]['url'], root+'contact')
        self.assertEqual([x['state'] for x in report['checks']], ['Reached', 'Broken', 'Needs a manual check'])
        self.assertEqual((report['phone_count'], report['email_count']), (1, 1))
        self.assertTrue(report['contacts'][0]['top'])
        self.assertIn('HTTP 404: https://example.com/old', report['note'])
        self.assertNotIn('token=', report['note'])

    def test_link_budget(self):
        html = ''.join(f'<a href="/p{i}">Page {i}</a>' for i in range(30))
        def fake(url, body=False):
            return 200, url, html if body else ''
        report = audit('example.com', fake)
        self.assertEqual(report['eligible'], 30)
        self.assertEqual(len(report['checks']), 12)

    def test_failed_landing_page_has_no_verdict(self):
        with self.assertRaisesRegex(ValueError, 'HTTP 429'):
            audit('example.com', lambda url, **_: (429, url, ''))

    def test_normalization(self):
        self.assertEqual(normalize('ExAmPle.com/about#crew', True), 'https://example.com/about')
        for url in ('http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'https://me@example.com/',
                    'ftp://example.com/', 'https://example.com:8080/', 'https://example.com/?key=secret',
                    'https://example.com/wp-admin/', 'https://example.com\\@other.example/'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                normalize(url)

    def test_dns_denies_private_and_mixed_answers(self):
        def addr(ip):
            return socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443)
        for private in ('127.0.0.1', '169.254.169.254', '10.0.0.1', '224.0.0.1'):
            with patch('socket.getaddrinfo', return_value=[addr('93.184.216.34'), addr(private)]):
                with self.assertRaises(ValueError):
                    public_addresses('example.com', 443)
        with patch('socket.getaddrinfo', return_value=[addr('93.184.216.34')]):
            self.assertEqual(public_addresses('example.com', 443), ['93.184.216.34'])


if __name__ == '__main__':
    unittest.main()
