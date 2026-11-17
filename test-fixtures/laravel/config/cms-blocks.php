<?php

return [
	'hero' => [
		'labelKey' => 'admin.common.created_by',
		'partial' => 'hero',
		'fields' => [
			'title' => ['input' => 'text'],
			'body' => ['input' => 'html', 'html-preset' => 'minimal'],
		],
		'formLayout' => [
			'title',
			['field' => 'body', 'props' => ['label' => 'not a field']],
			'missing',
		],
	],
];
