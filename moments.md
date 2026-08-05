---
layout: default
title: Moments
permalink: /moments/
---

# <span data-en="Moments" data-zh="动态">Moments</span>

<p data-en="Small updates: music, videos, photos, and fragments that do not need to become full technical posts." data-zh="这里放一点近况，比如音乐、视频、照片，或者一些还没整理成文章的小片段。">Small updates: music, videos, photos, and fragments that do not need to become full technical posts.</p>

{% assign moments = site.moments | sort: "date" | reverse %}
{% if moments.size > 0 %}
<div class="moments-list">
  {% for moment in moments %}
    <article class="moment-entry moment-{{ moment.type | default: 'note' }}">
      <div class="moment-marker" aria-hidden="true">{{ moment.icon | default: "📝" }}</div>
      <div class="moment-card{% unless moment.media %} moment-card-text{% endunless %}">
        <div class="moment-body">
          <div class="moment-meta">
            <time datetime="{{ moment.date | date_to_xmlschema }}">{{ moment.date | date: "%Y-%m-%d" }}</time>
            <span class="moment-type">{{ moment.type_label | default: moment.type | default: "随记" }}</span>
          </div>
          <h2><a href="{{ moment.url | relative_url }}">{{ moment.title }}</a></h2>
          {% if moment.description %}
            <p class="moment-description">{{ moment.description }}</p>
          {% endif %}
          <a href="{{ moment.url | relative_url }}" class="moment-read-more">
            <span data-en="Read moment" data-zh="查看动态">Read moment</span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
        {% if moment.media %}
          <a href="{{ moment.url | relative_url }}" class="moment-media" aria-label="{{ moment.title }}">
            <img src="{{ moment.media | relative_url }}" alt="{{ moment.title }}" loading="lazy">
          </a>
        {% endif %}
      </div>
    </article>
  {% endfor %}
</div>
{% else %}
{% include barren-game.html %}
{% endif %}
