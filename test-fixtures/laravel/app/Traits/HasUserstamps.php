<?php

namespace App\Traits;

trait HasUserstamps {
	public function creator(): BelongsTo {
		return $this->belongsTo($this->userstampsModel(), 'created_by');
	}

	protected function userstampsModel(): string {
		$class = config('userstamps.model');
		return $class;
	}
}
