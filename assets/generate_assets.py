"""
Assets Generator for KenEasy Gemini MCP Auto Helper
Generates all v4.2.0 real-UI promotional graphics and documentation visuals (EN & ZH).
Run: python assets/generate_assets.py
"""

from render_v42_showcase import main as render_v42_all


def main():
    print("Generating v4.2.0 real-UI showcase assets for KenEasy Gemini MCP Auto Helper...")
    render_v42_all()


if __name__ == '__main__':
    main()
